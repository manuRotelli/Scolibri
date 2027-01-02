package fr.scolibri.app

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class Parcours {
  lateinit var adresse: String
  lateinit var script: String
  lateinit var lecture: String
}

/** Ouvre la page de connexion et rend l'accès obtenu, absent si l'utilisateur la referme. */
@TauriPlugin
class ConnexionPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun ouvrir(invoke: Invoke) {
    val parcours = invoke.parseArgs(Parcours::class.java)
    val intent = Intent(activity, ConnexionActivity::class.java)
      .putExtra(ConnexionActivity.ADRESSE, parcours.adresse)
      .putExtra(ConnexionActivity.SCRIPT, parcours.script)
      .putExtra(ConnexionActivity.LECTURE, parcours.lecture)
    startActivityForResult(invoke, intent, "retour")
  }

  @ActivityCallback
  fun retour(invoke: Invoke, resultat: ActivityResult) {
    val acces = resultat.data?.getStringExtra(ConnexionActivity.ACCES)
    invoke.resolve(JSObject().apply { if (acces != null) put("acces", JSObject(acces)) })
  }
}
