package app.bodybase.sync

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.TimeUnit

class SyncError(message: String, val retry: Boolean) : Exception(message)

/** Verbindung zu BodyBase: POST zum Senden, GET als Verbindungstest. */
class Api(base: String, private val key: String) {
    val endpoint = normalize(base)

    companion object {
        fun normalize(input: String): String {
            var s = input.trim().trimEnd('/')
            if (s.isEmpty()) return s
            if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://$s"
            if (!s.contains("/api/ingest/")) s = "$s/api/ingest/health-connect"
            return s
        }
    }

    private class Res(val code: Int, val body: String)

    private fun call(method: String, json: String?, path: String = ""): Res {
        if (endpoint.isEmpty()) throw SyncError("Bitte die Adresse deines BodyBase eintragen.", retry = false)
        val conn = try {
            URL(endpoint + path).openConnection() as HttpURLConnection
        } catch (e: Exception) {
            throw SyncError("Ungültige Adresse: $endpoint", retry = false)
        }
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 90_000
            conn.setRequestProperty("X-API-Key", key)
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("User-Agent", "BodyBaseSync/${BuildConfig.VERSION_NAME}")
            if (json != null) {
                val bytes = json.toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val code = conn.responseCode
            val stream = if (code < 400) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
            return Res(code, body)
        } catch (e: IOException) {
            throw SyncError("Server nicht erreichbar (${e.message ?: e.javaClass.simpleName}).", retry = true)
        } finally {
            conn.disconnect()
        }
    }

    private fun problem(r: Res): SyncError {
        val detail = runCatching { JSONObject(r.body).optString("detail") }.getOrNull()?.takeIf { it.isNotBlank() }
        val text = when (r.code) {
            401, 403 -> "Schlüssel abgelehnt. Bitte den Schlüssel aus BodyBase (Quellen → Android Health Connect) eintragen."
            404 -> "Adresse nicht gefunden (HTTP 404). Stimmt die Adresse?"
            405 -> "Dein BodyBase ist zu alt. Bitte auf dem Server „bodybase update“ ausführen."
            413 -> "Daten zu groß für den Proxy vor BodyBase (HTTP 413)."
            in 500..599 -> "BodyBase hat einen Fehler gemeldet (HTTP ${r.code})${detail?.let { ": $it" } ?: "."}"
            else -> "HTTP ${r.code}${detail?.let { ": $it" } ?: ""}"
        }
        return SyncError(text, retry = r.code >= 500 || r.code == 408 || r.code == 429)
    }

    /** Verbindungstest; liefert eine Erfolgsmeldung oder wirft SyncError. */
    fun test(): String {
        val r = call("GET", null)
        if (r.code !in 200..299) throw problem(r)
        val account = runCatching { JSONObject(r.body).optString("account") }.getOrNull()
        return if (!account.isNullOrBlank()) "Verbunden mit dem Konto $account" else "Verbindung steht"
    }

    /** Tagesstand für die Widgets. */
    fun widget(): JSONObject {
        val r = call("GET", null, "/widget")
        if (r.code !in 200..299) throw problem(r)
        return JSONObject(r.body)
    }

    fun send(kind: String, items: List<JSONObject>, aggregated: Boolean = false) {
        val body = JSONObject()
            .put("timestamp", Instant.now().toString())
            .put("app_version", BuildConfig.VERSION_NAME)
            .put("app", "BodyBase Sync")
            .put("timezone", ZoneId.systemDefault().id)
            .put(kind, JSONArray(items))
        if (aggregated) body.put("interval_aggregated", true)
        val r = call("POST", body.toString())
        if (r.code !in 200..299) throw problem(r)
    }
}

/** Gemeinsamer Zustand für Oberfläche und Hintergrund-Abgleich. */
object Sync {
    val running = MutableStateFlow(false)
    val progress = MutableStateFlow("")
    val version = MutableStateFlow(0)
    val mutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val WINDOW: Duration = Duration.ofDays(7)
    private const val CHUNK = 1500
    private val DAY = DateTimeFormatter.ofPattern("d. MMM", Locale.GERMAN).withZone(ZoneId.systemDefault())

    fun startNow(ctx: Context) {
        if (running.value) return
        val app = ctx.applicationContext
        scope.launch { runCatching { run(app, background = false) } }
    }

    /**
     * Liest je Datenart alles seit dem letzten erfolgreichen Abgleich (minus Überlappung) in Wochenfenstern und
     * schickt es in Paketen. Nach jedem Fenster wird der Stand gespeichert: Ein abgebrochener Lauf macht dort weiter.
     */
    suspend fun run(ctx: Context, background: Boolean): Unit = mutex.withLock {
        running.value = true
        val prefs = Prefs(ctx)
        prefs.lastAttempt = System.currentTimeMillis()
        val counts = linkedMapOf<String, Int>()
        val problems = mutableListOf<String>()
        try {
            if (prefs.url.isBlank() || prefs.key.isBlank()) throw SyncError("Adresse und Schlüssel fehlen.", retry = false)
            if (HealthConnectClient.getSdkStatus(ctx) != HealthConnectClient.SDK_AVAILABLE) {
                throw SyncError("Health Connect ist auf diesem Gerät nicht verfügbar.", retry = false)
            }
            val client = HealthConnectClient.getOrCreate(ctx)
            val granted = client.permissionController.getGrantedPermissions()
            val kinds = Kinds.ALL.filter { it.permission in granted }
            if (kinds.isEmpty() && !ScreenTime.granted(ctx)) throw SyncError("Noch kein Zugriff auf Health Connect erlaubt.", retry = false)
            val api = Api(prefs.url, prefs.key)
            // Ab Version mit Stundensummen: Schritte & Co. einmal neu senden, damit doppelt gezählte Rohdaten ersetzt werden
            if (!prefs.aggregatedResent) {
                Kinds.ALL.filter { it.aggregated }.forEach { prefs.clearCursor(it.key) }
                prefs.aggregatedResent = true
            }
            val now = Instant.now()
            if (!prefs.aggregatedFull) {
                // Schritte & Co. einmal für zwei Jahre neu senden (Health Connect liefert, was es hat; der Server ersetzt Rohdaten)
                Kinds.ALL.filter { it.aggregated }.forEach { prefs.setCursor(it.key, now.minus(Duration.ofDays(730)).plus(it.overlap)) }
                prefs.aggregatedFull = true
                prefs.aggregatedResent = true
            }
            for (kind in kinds) {
                var from = prefs.cursor(kind.key)?.minus(kind.overlap) ?: now.minus(Duration.ofDays(30))
                var sent = 0
                while (from < now) {
                    val to = minOf(from.plus(WINDOW), now)
                    progress.value = "${kind.label} · ab ${DAY.format(from)}"
                    val items = try {
                        kind.read(client, from, to)
                    } catch (e: SecurityException) {
                        problems += "${kind.label}: kein Zugriff" + if (background) " im Hintergrund" else ""
                        null
                    } catch (e: Exception) {
                        if (from.isBefore(now.minus(Duration.ofDays(31)))) {
                            // weit zurück liefert Health Connect ohne Verlaufszugriff nichts: überspringen statt hängen bleiben
                            prefs.setCursor(kind.key, to)
                            from = to
                            continue
                        }
                        problems += "${kind.label}: ${e.message ?: e.javaClass.simpleName}"
                        null
                    } ?: break
                    for (part in items.chunked(CHUNK)) api.send(kind.key, part, kind.aggregated)
                    sent += items.size
                    prefs.setCursor(kind.key, to)
                    from = to
                }
                counts[kind.key] = sent
            }
            // GPS-Strecken anderer Apps (Google Fit, Google Health …) gibt Health Connect nur her, solange BodyBase Sync
            // im Vordergrund läuft: beim Öffnen der App die Trainings der letzten 30 Tage nachholen
            if (!background && granted.contains(Kinds.ALL.first { it.key == "exercise" }.permission)) {
                try {
                    progress.value = "GPS-Strecken"
                    counts["routes"] = catchUpRoutes(client, api, prefs, now)
                } catch (e: SyncError) {
                    throw e
                } catch (e: Exception) {
                    problems += "GPS-Strecken: ${e.message ?: e.javaClass.simpleName}"
                }
            }
            // Bildschirmzeit (eigene Freigabe, nicht über Health Connect); Android hebt die Ereignisse nur einige Tage auf
            if (ScreenTime.granted(ctx)) {
                try {
                    val from = prefs.cursor(ScreenTime.KEY)?.minus(Duration.ofHours(26)) ?: now.minus(Duration.ofDays(7))
                    progress.value = "Bildschirmzeit"
                    val items = ScreenTime.hourly(ctx, maxOf(from, now.minus(Duration.ofDays(9))), now)
                    for (part in items.chunked(CHUNK)) api.send(ScreenTime.KEY, part, aggregated = true)
                    counts[ScreenTime.KEY] = items.count { it.optDouble("minutes") > 0 }
                    prefs.setCursor(ScreenTime.KEY, now)
                } catch (e: SyncError) {
                    throw e
                } catch (e: Exception) {
                    problems += "Bildschirmzeit: ${e.message ?: e.javaClass.simpleName}"
                }
            }
            prefs.lastRun = System.currentTimeMillis()
            Widgets.requestUpdate(ctx)
            prefs.lastCounts = counts
            prefs.total = prefs.total + counts.values.sum()
            prefs.lastError = problems.joinToString("\n").ifBlank { null }
        } catch (e: SyncError) {
            prefs.lastError = e.message
            throw e
        } catch (e: Exception) {
            prefs.lastError = e.message ?: e.javaClass.simpleName
            throw SyncError(prefs.lastError ?: "Fehler", retry = true)
        } finally {
            running.value = false
            progress.value = ""
            version.value = version.value + 1
        }
        Unit
    }
}

/** Trainings der letzten 30 Tage: Strecken nachschicken, die im Hintergrund nicht lesbar waren. Gibt die Zahl der geschickten zurück. */
suspend fun catchUpRoutes(client: HealthConnectClient, api: Api, prefs: Prefs, now: Instant): Int {
    val done = prefs.routesDone.toMutableSet()
    val pending = mutableListOf<String>()
    var missing = 0
    val items = mutableListOf<JSONObject>()
    val sessions = client.all<ExerciseSessionRecord>(now.minus(Duration.ofDays(30)), now)
    for (r in sessions) {
        val id = r.metadata.id
        if (id in done) continue
        when (val res = routeOf(client, id)) {
            is RouteRes.Data -> { items += exerciseItem(client, r, res.points); done += id }
            RouteRes.Consent -> pending += id
            RouteRes.None -> { missing++; if (Duration.between(r.endTime, now) > Duration.ofDays(2)) done += id }
        }
    }
    for (part in items.chunked(50)) api.send("exercise", part)
    prefs.routesDone = done
    prefs.routesPending = pending
    prefs.routesMissing = missing
    return items.size
}

/** Eine einzelne, vom Nutzer freigegebene Strecke schicken (nach der Freigabe-Abfrage von Health Connect). */
suspend fun sendRoute(ctx: Context, id: String, route: androidx.health.connect.client.records.ExerciseRoute?) {
    val prefs = Prefs(ctx)
    prefs.routesPending = prefs.routesPending - id
    val points = route?.let { routePoints(it) } ?: return
    val client = HealthConnectClient.getOrCreate(ctx)
    val r = client.readRecord(ExerciseSessionRecord::class, id).record
    Api(prefs.url, prefs.key).send("exercise", listOf(exerciseItem(client, r, points)))
    prefs.routesDone = prefs.routesDone + id
}

class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = try {
        Sync.run(applicationContext, background = true)
        Result.success()
    } catch (e: SyncError) {
        if (e.retry && runAttemptCount < 3) Result.retry() else Result.failure()
    } catch (e: Exception) {
        Result.failure()
    }
}

object Scheduler {
    private const val NAME = "bodybase-sync"

    fun apply(ctx: Context, minutes: Int, replace: Boolean = true) {
        val wm = WorkManager.getInstance(ctx.applicationContext)
        if (minutes <= 0) {
            wm.cancelUniqueWork(NAME)
            return
        }
        val req = PeriodicWorkRequestBuilder<SyncWorker>(minutes.toLong().coerceAtLeast(15), TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES)
            .build()
        wm.enqueueUniquePeriodicWork(NAME, if (replace) ExistingPeriodicWorkPolicy.UPDATE else ExistingPeriodicWorkPolicy.KEEP, req)
    }
}
