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
import kotlin.concurrent.thread

/**
 * Copy and hash of very large local files (AI models), off the JS thread, with progress and cancel. No network.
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
    } else File(u.path ?: throw CodedException("Not a file.")).inputStream()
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
    Function("cancel") { job: String -> running.computeIfPresent(job) { _, _ -> true }; Unit }
    Function("memoryBytes") {
      val info = ActivityManager.MemoryInfo()
      (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
      info.totalMem.toDouble()
    }
  }
}
