package fr.scolibri.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/** Page de connexion de l'ENT ou de Pronote, dans une WebView sans aucun lien avec celle de l'application. */
class ConnexionActivity : AppCompatActivity() {
  companion object {
    const val ADRESSE = "adresse"
    const val SCRIPT = "script"
    const val LECTURE = "lecture"
    const val ACCES = "acces"
    private const val INTERVALLE = 500L
  }

  private val horloge = Handler(Looper.getMainLooper())
  private lateinit var page: WebView
  private lateinit var lecture: String

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val adresse = intent.getStringExtra(ADRESSE)
    val script = intent.getStringExtra(SCRIPT)
    lecture = intent.getStringExtra(LECTURE).orEmpty()
    if (adresse == null || script == null) return finish()

    // Montre le site affiché : l'utilisateur sait à qui il donne son mot de passe.
    val site = TextView(this).apply { setPadding(32, 24, 32, 24) }
    page = WebView(this)
    val desLeDebut = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    if (desLeDebut) WebViewCompat.addDocumentStartJavaScript(page, script, setOf("*"))
    page.settings.javaScriptEnabled = true
    page.settings.domStorageEnabled = true
    page.settings.allowFileAccess = false
    page.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.scheme != "https"

      override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        site.text = android.net.Uri.parse(url).host.orEmpty()
        if (!desLeDebut) view.evaluateJavascript(script, null)
      }
    }
    val cadre = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      addView(site, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
      addView(page, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
    }
    ViewCompat.setOnApplyWindowInsetsListener(cadre) { vue, marges ->
      val m = marges.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      vue.setPadding(m.left, m.top, m.right, m.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setContentView(cadre)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (page.canGoBack()) page.goBack() else finish()
      }
    })

    // Repartir sans session : un autre compte a pu se connecter avant.
    CookieManager.getInstance().removeAllCookies { if (!isDestroyed) page.loadUrl(adresse) }
    horloge.postDelayed(::consulter, INTERVALLE)
  }

  private fun consulter() {
    page.evaluateJavascript(lecture) { valeur ->
      if (isFinishing || isDestroyed) return@evaluateJavascript
      if (valeur == null || valeur == "null") horloge.postDelayed(::consulter, INTERVALLE)
      else {
        setResult(Activity.RESULT_OK, Intent().putExtra(ACCES, valeur))
        finish()
      }
    }
  }

  override fun onDestroy() {
    horloge.removeCallbacksAndMessages(null)
    if (::page.isInitialized) page.destroy()
    // Ni l'ENT ni Pronote ne gardent leur session sur cet appareil.
    CookieManager.getInstance().removeAllCookies(null)
    super.onDestroy()
  }
}
