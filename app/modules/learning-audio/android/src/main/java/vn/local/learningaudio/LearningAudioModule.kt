package vn.local.learningaudio

import android.Manifest
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Locale

/**
 * The one native audio engine of the app: platform TextToSpeech, MediaPlayer playback of local files, and MediaRecorder for user-started
 * recordings. No network, no third-party libraries. Nothing is claimed about a voice that the platform did not report; recording stops
 * whenever the app leaves the foreground.
 */
class LearningAudioModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var tts: TextToSpeech? = null
  private var ttsReady = false
  private var ttsEngine: String? = null
  private val ttsWaiters = mutableListOf<(Boolean) -> Unit>()
  private var player: MediaPlayer? = null
  private var recorder: MediaRecorder? = null
  private var recPath: String? = null
  private var recStartedAt = 0L
  private var focus: AudioFocusRequest? = null

  private fun audioManager() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private fun takeFocus() {
    if (Build.VERSION.SDK_INT >= 26) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).build()
      audioManager().requestAudioFocus(req); focus = req
    }
  }
  private fun dropFocus() { if (Build.VERSION.SDK_INT >= 26) focus?.let { audioManager().abandonAudioFocusRequest(it) }; focus = null }

  private fun withTts(cb: (Boolean) -> Unit) {
    if (ttsReady) { cb(true); return }
    synchronized(ttsWaiters) { ttsWaiters.add(cb) }
    if (tts != null) return
    tts = TextToSpeech(context) { status ->
      ttsReady = status == TextToSpeech.SUCCESS
      if (ttsReady) {
        ttsEngine = tts?.defaultEngine
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
          override fun onStart(id: String?) { sendEvent("onTtsStart", Bundle().apply { putString("id", id) }) }
          override fun onDone(id: String?) { dropFocus(); sendEvent("onTtsDone", Bundle().apply { putString("id", id) }) }
          @Deprecated("Deprecated in Java") override fun onError(id: String?) { dropFocus(); sendEvent("onTtsError", Bundle().apply { putString("id", id); putInt("code", -1) }) }
          override fun onError(id: String?, errorCode: Int) { dropFocus(); sendEvent("onTtsError", Bundle().apply { putString("id", id); putInt("code", errorCode) }) }
          override fun onStop(id: String?, interrupted: Boolean) { dropFocus(); sendEvent("onTtsStopped", Bundle().apply { putString("id", id) }) }
        })
      } else { tts?.shutdown(); tts = null }
      val ws = synchronized(ttsWaiters) { val c = ttsWaiters.toList(); ttsWaiters.clear(); c }
      ws.forEach { it(ttsReady) }
    }
  }

  private fun localeOf(tag: String): Locale = Locale.forLanguageTag(tag)

  private fun releasePlayer() { try { player?.release() } catch (_: Exception) {}; player = null; dropFocus() }

  private fun stopRecorder(): Long {
    val r = recorder ?: return 0L
    recorder = null
    var ms = System.currentTimeMillis() - recStartedAt
    try { r.stop() } catch (_: Exception) { ms = 0L; recPath?.let { File(it).delete() } } // stop() throws when nothing was recorded
    try { r.release() } catch (_: Exception) {}
    return ms
  }

  override fun definition() = ModuleDefinition {
    Name("LearningAudio")
    Events("onTtsStart", "onTtsDone", "onTtsError", "onTtsStopped", "onPlayerDone", "onPlayerError", "onRecordingStopped")

    // ---------------------------------------------------------------- platform TTS
    AsyncFunction("ttsInfo") { promise: Promise ->
      withTts { ok ->
        if (!ok) { promise.resolve(Bundle().apply { putBoolean("available", false) }); return@withTts }
        promise.resolve(Bundle().apply { putBoolean("available", true); putString("engine", ttsEngine) })
      }
    }

    // Every voice the engine reports, with the facts the platform gives (never an inferred "offline" claim).
    AsyncFunction("ttsVoices") { promise: Promise ->
      withTts { ok ->
        if (!ok) { promise.resolve(emptyList<Bundle>()); return@withTts }
        val out = try {
          (tts?.voices ?: emptySet<Voice>()).map { v ->
            Bundle().apply {
              putString("name", v.name); putString("locale", v.locale.toLanguageTag())
              putInt("quality", v.quality); putInt("latency", v.latency)
              putBoolean("networkRequired", v.isNetworkConnectionRequired)
              putBoolean("notInstalled", v.features?.contains("notInstalled") == true)
            }
          }
        } catch (e: Exception) { emptyList<Bundle>() }
        promise.resolve(out)
      }
    }

    // TextToSpeech.isLanguageAvailable: 0 available, 1 country available, 2 country+variant, -1 missing data, -2 not supported
    AsyncFunction("ttsLanguageStatus") { tag: String, promise: Promise ->
      withTts { ok -> promise.resolve(if (ok) (tts?.isLanguageAvailable(localeOf(tag)) ?: -2) else -2) }
    }

    AsyncFunction("ttsSpeak") { id: String, text: String, tag: String, voiceName: String?, rate: Double, strictRegion: Boolean, promise: Promise ->
      withTts { ok ->
        val t = tts
        if (!ok || t == null) { promise.resolve("unavailable"); return@withTts }
        var chosen: Voice? = null
        if (!voiceName.isNullOrEmpty()) chosen = t.voices?.firstOrNull { it.name == voiceName }
        val set = if (chosen != null) t.setVoice(chosen) else t.setLanguage(localeOf(tag))
        // strictRegion: a language-only match (e.g. "zh" for zh-TW) could speak another country's Mandarin, so it is refused.
        val regionOnlyLanguage = chosen == null && strictRegion && set == TextToSpeech.LANG_AVAILABLE
        if (set == TextToSpeech.LANG_MISSING_DATA || set == TextToSpeech.LANG_NOT_SUPPORTED || set == TextToSpeech.ERROR || regionOnlyLanguage) { promise.resolve("no-voice"); return@withTts }
        t.setSpeechRate(rate.toFloat().coerceIn(0.25f, 2.0f))
        takeFocus()
        val r = t.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
        promise.resolve(if (r == TextToSpeech.SUCCESS) "ok" else "error")
      }
    }

    AsyncFunction("ttsStop") { tts?.stop(); dropFocus() }

    // Render text to a WAV file with the platform voice (used to make development preview audio; the file is not a recording of a person).
    AsyncFunction("ttsSynthesize") { id: String, text: String, tag: String, voiceName: String?, path: String, strictRegion: Boolean, promise: Promise ->
      withTts { ok ->
        val t = tts
        if (!ok || t == null) { promise.resolve("unavailable"); return@withTts }
        var chosen: Voice? = null
        if (!voiceName.isNullOrEmpty()) chosen = t.voices?.firstOrNull { it.name == voiceName }
        val set = if (chosen != null) t.setVoice(chosen) else t.setLanguage(localeOf(tag))
        val regionOnlyLanguage = chosen == null && strictRegion && set == TextToSpeech.LANG_AVAILABLE
        if (set == TextToSpeech.LANG_MISSING_DATA || set == TextToSpeech.LANG_NOT_SUPPORTED || set == TextToSpeech.ERROR || regionOnlyLanguage) { promise.resolve("no-voice"); return@withTts }
        t.setSpeechRate(1.0f)
        val f = File(path); f.parentFile?.mkdirs()
        promise.resolve(if (t.synthesizeToFile(text, null, f, id) == TextToSpeech.SUCCESS) "ok" else "error")
      }
    }

    // ---------------------------------------------------------------- local file playback
    AsyncFunction("playFile") { path: String, rate: Double, startMs: Int, promise: Promise ->
      releasePlayer()
      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        mp.setDataSource(path)
        mp.setOnCompletionListener { dropFocus(); sendEvent("onPlayerDone", Bundle()) }
        mp.setOnErrorListener { _, what, _ -> dropFocus(); sendEvent("onPlayerError", Bundle().apply { putInt("code", what) }); true }
        mp.prepare()
        if (startMs > 0) mp.seekTo(startMs)
        if (Build.VERSION.SDK_INT >= 23) mp.playbackParams = mp.playbackParams.setSpeed(rate.toFloat().coerceIn(0.25f, 2.0f))
        takeFocus(); mp.start(); player = mp
        promise.resolve(mp.duration)
      } catch (e: Exception) { releasePlayer(); promise.reject("E_PLAY", e.message ?: "cannot play file", e) }
    }
    AsyncFunction("playerPause") { try { player?.pause() } catch (_: Exception) {} }
    AsyncFunction("playerResume") { try { player?.start() } catch (_: Exception) {} }
    AsyncFunction("playerSeek") { ms: Int -> try { player?.seekTo(ms) } catch (_: Exception) {} }
    AsyncFunction("playerSetRate") { rate: Double -> try { player?.let { if (Build.VERSION.SDK_INT >= 23) { val wasPlaying = it.isPlaying; it.playbackParams = it.playbackParams.setSpeed(rate.toFloat().coerceIn(0.25f, 2.0f)); if (!wasPlaying) it.pause() } } } catch (_: Exception) {} }
    AsyncFunction("playerStop") { releasePlayer() }
    AsyncFunction("playerStatus") {
      val p = player
      Bundle().apply {
        putBoolean("active", p != null)
        putBoolean("playing", try { p?.isPlaying == true } catch (_: Exception) { false })
        putInt("positionMs", try { p?.currentPosition ?: 0 } catch (_: Exception) { 0 })
        putInt("durationMs", try { p?.duration ?: 0 } catch (_: Exception) { 0 })
      }
    }

    // ---------------------------------------------------------------- recording (explicit user action only)
    AsyncFunction("micStatus") { promise: Promise -> Permissions.getPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.RECORD_AUDIO) }
    AsyncFunction("micRequest") { promise: Promise -> Permissions.askForPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.RECORD_AUDIO) }

    AsyncFunction("recStart") { path: String, promise: Promise ->
      if (appContext.permissions?.hasGrantedPermissions(Manifest.permission.RECORD_AUDIO) != true) { promise.reject("E_PERMISSION", "Microphone permission is not granted", null); return@AsyncFunction }
      if (recorder != null) { promise.reject("E_BUSY", "Already recording", null); return@AsyncFunction }
      try {
        tts?.stop(); releasePlayer()
        val f = File(path); f.parentFile?.mkdirs()
        @Suppress("DEPRECATION")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        r.setAudioSource(MediaRecorder.AudioSource.MIC)
        r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        r.setAudioSamplingRate(16000); r.setAudioEncodingBitRate(48000)
        r.setOutputFile(f.absolutePath)
        r.prepare(); r.start()
        recorder = r; recPath = f.absolutePath; recStartedAt = System.currentTimeMillis()
        promise.resolve(null)
      } catch (e: Exception) { try { recorder?.release() } catch (_: Exception) {}; recorder = null; promise.reject("E_REC", e.message ?: "cannot start recording", e) }
    }
    AsyncFunction("recStop") { Bundle().apply { val ms = stopRecorder(); putInt("durationMs", ms.toInt()); putString("path", recPath) } }
    AsyncFunction("recStatus") { Bundle().apply { putBoolean("recording", recorder != null); putInt("elapsedMs", if (recorder != null) (System.currentTimeMillis() - recStartedAt).toInt() else 0) } }

    // ---------------------------------------------------------------- lifecycle: nothing records or speaks in the background
    OnActivityEntersBackground {
      if (recorder != null) { val ms = stopRecorder(); sendEvent("onRecordingStopped", Bundle().apply { putString("reason", "background"); putInt("durationMs", ms.toInt()); putString("path", recPath) }) }
      tts?.stop(); try { player?.pause() } catch (_: Exception) {}
    }
    OnDestroy { stopRecorder(); releasePlayer(); tts?.stop(); tts?.shutdown(); tts = null; ttsReady = false }
  }
}
