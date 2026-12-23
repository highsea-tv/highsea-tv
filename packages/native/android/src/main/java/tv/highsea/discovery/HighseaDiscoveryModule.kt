// SPDX-License-Identifier: AGPL-3.0-only
// Finding highsea servers on this network on Android (ADR 0020; docs/plans/android-tv.md ›
// Discovery): NsdManager browses `_highsea._tcp` and resolves each service it finds to an address,
// a port and its TXT record, which carries the server's id
// (https://developer.android.com/reference/android/net/nsd/NsdManager), sending the same
// `onFound` and `onState` events as the Apple side's NWBrowser (../../../../../../ios).
//
// Resolving: before Android 14 (API 34) `resolveService` takes one service at a time and answers
// FAILURE_ALREADY_ACTIVE to a second, so services wait their turn; from 34 it's deprecated for
// `registerServiceInfoCallback`, which is unregistered after its first answer. No permission is
// needed while the app targets API 36: Android 17's ACCESS_LOCAL_NETWORK applies to apps targeting
// 37 (https://developer.android.com/privacy-and-security/local-network-permission).
package tv.highsea.discovery

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.util.concurrent.Executors

private const val SERVICE_TYPE = "_highsea._tcp"

class HighseaDiscoveryModule : Module() {
  private val lock = Any()
  private var discovery: NsdManager.DiscoveryListener? = null
  private val waiting = ArrayDeque<NsdServiceInfo>()
  private var resolving = false
  private val callbacks = mutableListOf<NsdManager.ServiceInfoCallback>()
  private val executor = Executors.newSingleThreadExecutor()

  private val nsd: NsdManager?
    get() = appContext.reactContext?.getSystemService(Context.NSD_SERVICE) as? NsdManager

  override fun definition() = ModuleDefinition {
    Name("HighseaDiscovery")
    Events("onFound", "onState")

    Function("start") { begin() }
    Function("stop") { end() }

    OnDestroy {
      end()
      executor.shutdown()
    }
  }

  private fun begin() {
    end()
    val manager = nsd ?: return sendEvent("onState", mapOf("state" to "failed", "message" to "no NsdManager"))
    val listener = object : NsdManager.DiscoveryListener {
      override fun onDiscoveryStarted(serviceType: String) {
        sendEvent("onState", mapOf("state" to "browsing"))
      }

      override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
        synchronized(lock) { if (discovery === this) discovery = null }
        sendEvent("onState", mapOf("state" to "failed", "message" to "NsdManager error $errorCode"))
      }

      override fun onServiceFound(info: NsdServiceInfo) = resolve(info)

      override fun onServiceLost(info: NsdServiceInfo) {}

      override fun onDiscoveryStopped(serviceType: String) {}

      override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
    }
    synchronized(lock) { discovery = listener }
    manager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
  }

  private fun end() {
    val manager = nsd
    val listener: NsdManager.DiscoveryListener?
    val registered: List<NsdManager.ServiceInfoCallback>
    synchronized(lock) {
      listener = discovery
      discovery = null
      waiting.clear()
      resolving = false
      registered = callbacks.toList()
      callbacks.clear()
    }
    if (manager == null) return
    if (listener != null) runCatching { manager.stopServiceDiscovery(listener) }
    if (Build.VERSION.SDK_INT >= 34)
      for (c in registered) runCatching { manager.unregisterServiceInfoCallback(c) }
  }

  private fun resolve(info: NsdServiceInfo) {
    val manager = nsd ?: return
    if (Build.VERSION.SDK_INT >= 34) return resolveByCallback(manager, info)
    synchronized(lock) {
      if (discovery == null) return
      if (resolving) {
        waiting.addLast(info)
        return
      }
      resolving = true
    }
    resolveOne(manager, info)
  }

  @Suppress("DEPRECATION")
  private fun resolveOne(manager: NsdManager, info: NsdServiceInfo) {
    manager.resolveService(
      info,
      object : NsdManager.ResolveListener {
        override fun onServiceResolved(resolved: NsdServiceInfo) {
          send(resolved, listOfNotNull(resolved.host))
          next(manager)
        }

        override fun onResolveFailed(failed: NsdServiceInfo, errorCode: Int) = next(manager)
      },
    )
  }

  private fun next(manager: NsdManager) {
    val info = synchronized(lock) {
      val n = if (discovery == null) null else waiting.removeFirstOrNull()
      resolving = n != null
      n
    } ?: return
    resolveOne(manager, info)
  }

  private fun resolveByCallback(manager: NsdManager, info: NsdServiceInfo) {
    if (Build.VERSION.SDK_INT < 34) return
    val callback = object : NsdManager.ServiceInfoCallback {
      private var answered = false

      override fun onServiceUpdated(updated: NsdServiceInfo) {
        if (answered) return
        answered = true
        send(updated, updated.hostAddresses)
        synchronized(lock) { callbacks.remove(this) }
        runCatching { manager.unregisterServiceInfoCallback(this) }
      }

      override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {
        synchronized(lock) { callbacks.remove(this) }
      }

      override fun onServiceLost() {}

      override fun onServiceInfoCallbackUnregistered() {}
    }
    synchronized(lock) {
      if (discovery == null) return
      callbacks.add(callback)
    }
    manager.registerServiceInfoCallback(info, executor, callback)
  }

  /** The service as the page wants it: IPv4 first, since a link-local IPv6 address needs a zone
   *  a URL can't carry (as the Apple side does), and an IPv6 literal in brackets. */
  private fun send(info: NsdServiceInfo, addresses: List<InetAddress>) {
    val address = addresses.firstOrNull { it is Inet4Address }
      ?: addresses.firstOrNull { it is Inet6Address && !it.isLinkLocalAddress }
      ?: return
    val literal = address.hostAddress?.substringBefore('%') ?: return
    val host = if (address is Inet6Address) "[$literal]" else literal
    val id = info.attributes["id"]?.let { String(it, Charsets.UTF_8) } ?: ""
    sendEvent(
      "onFound",
      mapOf("id" to id, "name" to info.serviceName, "host" to host, "port" to info.port),
    )
  }
}
