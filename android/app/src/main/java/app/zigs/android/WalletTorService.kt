package app.zigs.android

import android.app.Application
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Parcel
import android.os.Process
import org.torproject.jni.TorService

/** Exposes only a verified loopback port to the wallet process. */
class WalletTorService : TorService() {
    private val status = object : Binder() {
        override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
            if (code != LISTENER || reply == null) return super.onTransact(code, data, reply, flags)
            check(getCallingUid() == Process.myUid())
            val ready = torControlConnection != null && getInfo("status/circuit-established") == "1"
            val port = if (ready) socksListener(getInfo("net/listeners/socks")) else null
            reply.writeNoException()
            reply.writeInt(port ?: 0)
            return true
        }
    }

    override fun onBind(intent: Intent): IBinder = status

    override fun onDestroy() {
        // tor-android 0.4.9.17 can destroy a mutex while its worker is
        // waiting on it. Release the entire native runtime together after
        // Android has detached the last client. Never terminate the app.
        if (Application.getProcessName() == "$packageName:wallet_tor") {
            Process.killProcess(Process.myPid())
        }
        super.onDestroy()
    }

    internal companion object {
        private const val LISTENER = IBinder.FIRST_CALL_TRANSACTION

        fun listener(binder: IBinder): Int? {
            val request = Parcel.obtain(binder)
            val reply = Parcel.obtain()
            try {
                if (!binder.transact(LISTENER, request, reply, 0)) throw WalletFlowError("Tor is unavailable.")
                reply.readException()
                return reply.readInt().takeIf { it in 1..65535 }
            } finally {
                request.recycle()
                reply.recycle()
            }
        }
    }
}
