package vn.local.learningfiles

import android.app.ActivityManager
import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/**
 * Copy, hash and unzip of local files, off the JS thread, with progress and cancel. No network.
 * Why not expo-file-system: its handle for a content:// file does not keep the ParcelFileDescriptor, so the garbage collector closes the file in the middle of a long read
 * ("Bad file descriptor", seen on 2026-12-22 with version 56), and hashing gigabytes in JavaScript is slow.
 */
class LearningFilesModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val running = ConcurrentHashMap<String, Boolean>() // job -> cancelled

  private fun open(uri: String): InputStream {
    val u = Uri.parse(uri)
    return if (u.scheme == "content") {
      val pfd = context.contentResolver.openFileDescriptor(u, "r") ?: throw CodedException("The file could not be opened.")
      ParcelFileDescriptor.AutoCloseInputStream(pfd) // owns the descriptor until it is closed
    } else if (u.scheme == "asset") context.assets.open(u.schemeSpecificPart) // "asset:name" = a file inside the app itself
    else File(u.path ?: throw CodedException("Not a file.")).inputStream()
  }

  /** Reads the whole file in 1 MiB pieces; reports progress about five times a second. */
  private fun pump(job: String, uri: String, sink: (ByteArray, Int) -> Unit): Long {
    var total = 0L
    var last = 0L
    open(uri).use { input ->
      val buf = ByteArray(1 shl 20)
      while (true) {
        if (running[job] == true) throw CodedException("Import cancelled.")
        val n = input.read(buf)
        if (n < 0) break
        sink(buf, n)
        total += n
        val now = System.currentTimeMillis()
        if (now - last > 200) { last = now; sendEvent("progress", mapOf("job" to job, "bytes" to total.toDouble())) }
      }
    }
    return total
  }

  private fun start(job: String, promise: Promise, work: () -> Any) {
    running[job] = false
    thread(name = "learning-files") {
      try { val r = work(); running.remove(job); promise.resolve(r) }
      catch (e: Throwable) { running.remove(job); promise.reject(if (e is CodedException) e else CodedException(e.message ?: "The file could not be read or written.")) }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LearningFiles")
    Events("progress")

    AsyncFunction("copy") { job: String, from: String, to: String, promise: Promise ->
      start(job, promise) {
        FileOutputStream(File(Uri.parse(to).path!!)).use { out ->
          val n = pump(job, from) { b, len -> out.write(b, 0, len) }
          out.fd.sync() // the manifest is written after this, so it must never exist without the data
          n.toDouble()
        }
      }
    }
    AsyncFunction("sha256") { job: String, uri: String, promise: Promise ->
      start(job, promise) {
        val d = MessageDigest.getInstance("SHA-256")
        pump(job, uri) { b, len -> d.update(b, 0, len) }
        d.digest().joinToString("") { "%02x".format(it) }
      }
    }
    /** First bytes of a file, to recognise its format. */
    AsyncFunction("head") { uri: String, count: Int ->
      open(uri).use { s ->
        val out = ArrayList<Int>()
        while (out.size < count.coerceIn(0, 64)) { val b = s.read(); if (b < 0) break; out.add(b) }
        out
      }
    }
    /**
     * Unpacks a pack bundle: every folder of the zip becomes a numbered folder in `to`. Only manifest.json and *.sqlite are written; everything else is skipped.
     * Paths inside the zip are never used as paths on the phone, so a crafted zip cannot write anywhere else, and the real unpacked size is limited, not the declared one.
     */
    AsyncFunction("unpackBundle") { job: String, from: String, to: String, maxBytes: Double, promise: Promise ->
      start(job, promise) {
        val dest = File(Uri.parse(to).path!!)
        val groups = LinkedHashMap<String, Int>()
        val out = ArrayList<Map<String, Any>>()
        val seen = HashSet<String>()
        var total = 0L
        var entries = 0
        ZipInputStream(open(from).buffered()).use { zip ->
          val buf = ByteArray(1 shl 16)
          while (true) {
            val e = zip.nextEntry ?: break
            if (++entries > 500) throw CodedException("The zip file holds too many files.")
            val path = e.name.replace('\\', '/')
            val name = path.substringAfterLast('/')
            if (e.isDirectory || path.startsWith("__MACOSX/") || !(name == "manifest.json" || Regex("[a-z]{1,20}\\.sqlite").matches(name))) continue
            val group = groups.getOrPut(path.substringBeforeLast('/', "")) { groups.size }
            if (!seen.add("$group/$name")) throw CodedException("The zip file holds $name twice in one folder.")
            val dir = File(dest, group.toString()).apply { mkdirs() }
            FileOutputStream(File(dir, name)).use { f ->
              while (true) {
                if (running[job] == true) throw CodedException("Import cancelled.")
                val n = zip.read(buf)
                if (n < 0) break
                total += n
                if (total > maxBytes) throw CodedException("There is not enough free space to unpack this file.")
                f.write(buf, 0, n)
              }
            }
            out.add(mapOf("group" to group, "name" to name))
          }
        }
        out
      }
    }
    Function("hasAsset") { name: String -> try { context.assets.open(name).close(); true } catch (e: java.io.IOException) { false } }
    Function("applicationId") { context.packageName }
    Function("cancel") { job: String -> running.computeIfPresent(job) { _, _ -> true }; Unit }
    Function("memoryBytes") {
      val info = ActivityManager.MemoryInfo()
      (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
      info.totalMem.toDouble()
    }
  }
}
