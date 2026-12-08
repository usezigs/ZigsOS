package app.zigs.android

import android.graphics.BitmapFactory
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val light = lightColorScheme(
    background = Color(0xFFF5F4F1), onBackground = Color(0xFF202020),
    surface = Color.White, onSurface = Color(0xFF202020),
    surfaceVariant = Color(0xFFF4F3EF), onSurfaceVariant = Color(0xFF565654),
    surfaceContainer = Color(0xFFEEEDE8), surfaceContainerHigh = Color(0xFFEEEDE8),
    outline = Color(0xFF777773), outlineVariant = Color(0xFFDCDAD6),
    primary = Color(0xFF202020), onPrimary = Color.White,
    secondaryContainer = Color(0xFFE2E1DD), onSecondaryContainer = Color(0xFF202020),
    error = Color(0xFFA52D37),
)
private val dark = darkColorScheme(
    background = Color(0xFF0C0C0C), onBackground = Color(0xFFF4F3F0),
    surface = Color(0xFF191919), onSurface = Color(0xFFF4F3F0),
    surfaceVariant = Color(0xFF131313), onSurfaceVariant = Color(0xFFB5B4B1),
    surfaceContainer = Color(0xFF101010), surfaceContainerHigh = Color(0xFF252525),
    outline = Color(0xFF828282), outlineVariant = Color(0xFF343434),
    primary = Color(0xFFF3F2EE), onPrimary = Color(0xFF171717),
    secondaryContainer = Color(0xFF343434), onSecondaryContainer = Color(0xFFF4F3F0),
    error = Color(0xFFF5A1A9),
)

@OptIn(ExperimentalTextApi::class)
private val brandFont = FontFamily(listOf(400, 500, 600, 700).map { weight ->
    Font(R.font.zigs_manrope, weight = FontWeight(weight),
        variationSettings = FontVariation.Settings(FontVariation.weight(weight)))
})

private fun type(size: Int, line: Int, weight: FontWeight = FontWeight.Normal, tracking: Double = 0.0) =
    TextStyle(fontFamily = brandFont, fontSize = size.sp, lineHeight = line.sp, fontWeight = weight,
        letterSpacing = tracking.sp, platformStyle = PlatformTextStyle(includeFontPadding = false),
        fontFeatureSettings = "tnum")

private val typography = Typography(
    displayMedium = type(42, 46, tracking = -1.35),
    displaySmall = type(38, 44, tracking = -1.1),
    headlineMedium = type(28, 36, FontWeight.Medium, -0.75),
    titleLarge = type(20, 28, FontWeight.SemiBold),
    titleMedium = type(17, 24, FontWeight.SemiBold),
    bodyLarge = type(15, 24),
    bodyMedium = type(14, 22),
    bodySmall = type(13, 20),
    labelLarge = type(14, 20, FontWeight.SemiBold),
    labelMedium = type(13, 18, FontWeight.Medium),
    labelSmall = type(12, 16, FontWeight.Medium),
)

@Composable
internal fun ZigsTheme(appearance: WalletAppearance = WalletAppearance.System, content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (appearance.dark(isSystemInDarkTheme())) dark else light,
        typography = typography, content = content)
}

@Composable
internal fun BrandImage(
    asset: String, modifier: Modifier, contentScale: ContentScale = ContentScale.Fit, tint: Color? = null,
) {
    val context = LocalContext.current
    val image = remember(context, asset) {
        context.assets.open(asset).use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = if (asset == "rail-zebra.png") 1 else 2 })
                ?.asImageBitmap()
        }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        image?.let { Image(it, contentDescription = null, modifier = Modifier.matchParentSize(),
            contentScale = contentScale, colorFilter = tint?.let { ColorFilter.tint(it) }) }
    }
}

@Composable
internal fun Glyph(@DrawableRes drawable: Int, description: String? = null, tint: Color? = null) {
    Icon(painterResource(drawable), contentDescription = description, modifier = Modifier.size(20.dp),
        tint = tint ?: androidx.compose.material3.LocalContentColor.current)
}

@Composable
internal fun ScreenTitle(text: String, description: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(text, style = MaterialTheme.typography.headlineMedium, modifier = Modifier.semantics { heading() })
        description?.let { QuietText(it) }
    }
}

@Composable
internal fun QuietText(text: String, modifier: Modifier = Modifier) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium, modifier = modifier)
}

@Composable
internal fun ExactText(value: String) {
    SelectionContainer { Text(value, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
}

@Composable
internal fun StatusText(text: String) {
    QuietText(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
internal fun WalletPanel(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(modifier, shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), content = content)
}

@Composable
internal fun WalletAction(
    text: String,
    modifier: Modifier = Modifier.fillMaxWidth(),
    enabled: Boolean = true,
    primary: Boolean = true,
    @DrawableRes icon: Int? = null,
    contentPadding: PaddingValues? = null,
    action: () -> Unit,
) {
    val target = modifier.heightIn(min = 48.dp)
    val shape = RoundedCornerShape(8.dp)
    val label: @Composable () -> Unit = {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            icon?.let { Glyph(it) }
            Text(text, style = MaterialTheme.typography.labelLarge)
        }
    }
    if (primary) Button(onClick = action, modifier = target, enabled = enabled, shape = shape,
        contentPadding = contentPadding ?: ButtonDefaults.ButtonWithIconContentPadding) { label() }
    else OutlinedButton(onClick = action, modifier = target, enabled = enabled, shape = shape,
        border = BorderStroke(1.dp, if (enabled) MaterialTheme.colorScheme.outline
            else MaterialTheme.colorScheme.outlineVariant),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
        contentPadding = contentPadding ?: ButtonDefaults.ContentPadding,
    ) { label() }
}

@Composable
internal fun WalletField(
    value: String,
    change: (String) -> Unit,
    label: String,
    busy: Boolean,
    keyboard: KeyboardType = KeyboardType.Text,
    secret: Boolean = false,
    singleLine: Boolean = true,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    trailing: (@Composable () -> Unit)? = null,
) {
    val scheme = MaterialTheme.colorScheme
    OutlinedTextField(value, change, Modifier.fillMaxWidth(), enabled = !busy, singleLine = singleLine,
        maxLines = maxLines,
        label = { Text(label) }, shape = RoundedCornerShape(8.dp), keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        trailingIcon = trailing,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = scheme.outline,
            focusedBorderColor = scheme.primary, unfocusedContainerColor = scheme.surfaceVariant,
            focusedContainerColor = scheme.surfaceVariant))
}
