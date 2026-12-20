package app.zigs.android

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal object ZigsHaptics {
    fun tick(view: View) {
        val code = if (Build.VERSION.SDK_INT >= 27) HapticFeedbackConstants.TEXT_HANDLE_MOVE
        else HapticFeedbackConstants.CLOCK_TICK
        runCatching { view.performHapticFeedback(code) }
    }

    fun confirm(view: View) {
        val code = if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM
        else HapticFeedbackConstants.LONG_PRESS
        runCatching { view.performHapticFeedback(code) }
    }
}

@Composable
internal fun rememberReducedMotion(): Boolean {
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    return !walletMotionEnabled() || lifecycle != Lifecycle.State.RESUMED
}

@Composable
internal fun rememberTiltOffset(): Pair<Float, Float> {
    val context = LocalContext.current
    val reduced = rememberReducedMotion()
    var tilt by remember { mutableStateOf(0f to 0f) }
    DisposableEffect(context, reduced) {
        if (reduced) {
            tilt = 0f to 0f
            return@DisposableEffect onDispose {}
        }
        val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        val sensor = manager?.getDefaultSensor(Sensor.TYPE_GRAVITY)
            ?: manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        if (manager == null || sensor == null) return@DisposableEffect onDispose {}
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                tilt = (event.values[0] / 9.81f).coerceIn(-1f, 1f) to (event.values[1] / 9.81f).coerceIn(-1f, 1f)
            }
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        runCatching { manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_UI) }
        onDispose { runCatching { manager.unregisterListener(listener) } }
    }
    return tilt
}

@Composable
internal fun PebbledLeatherGrain(modifier: Modifier = Modifier, alpha: Float = 0.07f) {
    BrandImage("pebbled-leather.png", modifier.alpha(alpha), ContentScale.Crop)
}

@Composable
internal fun ZebraShimmerSweepOverlay(triggerKey: Any?, modifier: Modifier = Modifier) {
    val reduced = rememberReducedMotion()
    val sweep = remember { Animatable(-0.4f) }
    LaunchedEffect(triggerKey, reduced) {
        sweep.snapTo(-0.4f)
        if (reduced || triggerKey == null) return@LaunchedEffect
        sweep.animateTo(1.4f, tween(900, easing = FastOutSlowInEasing))
    }
    if (sweep.value in -0.35f..1.35f && !reduced) {
        Canvas(modifier) {
            val x = size.width * sweep.value
            val band = size.width * 0.28f
            drawRect(
                brush = Brush.linearGradient(
                    colors = listOf(Color.Transparent, Color(0x22ECE4FD), Color(0x22CFE6E4), Color.Transparent),
                    start = Offset(x - band, 0f),
                    end = Offset(x + band, size.height),
                ),
            )
        }
    }
}

@Composable
internal fun TrackedKicker(text: String, modifier: Modifier = Modifier, color: Color = Color(0xFFCFE6E4)) {
    Text(
        text = text.uppercase(),
        fontFamily = FontFamily.Monospace,
        fontSize = 10.sp,
        letterSpacing = 1.4.sp,
        fontWeight = FontWeight.Medium,
        color = color,
        modifier = modifier,
    )
}

internal enum class ZigsChipTone(val bg: Color, val border: Color, val fg: Color) {
    Mint(Color(0x1FCFE6E4), Color(0x66CFE6E4), Color(0xFFCFE6E4)),
    Lavender(Color(0x24ECE4FD), Color(0x66ECE4FD), Color(0xFFECE4FD)),
    Amber(Color(0x24FFB84D), Color(0x66FFB84D), Color(0xFFFFD28A)),
    Coral(Color(0x24F5A1A9), Color(0x66F5A1A9), Color(0xFFF5A1A9)),
}

@Composable
internal fun ZigsStatusChip(label: String, tone: ZigsChipTone, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = CircleShape,
        color = tone.bg,
        border = BorderStroke(1.dp, tone.border),
    ) {
        Row(
            Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(6.dp).clip(CircleShape).background(tone.fg))
            Text(
                label,
                fontFamily = FontFamily.Monospace,
                fontSize = 10.sp,
                letterSpacing = 0.8.sp,
                color = tone.fg,
            )
        }
    }
}

@Composable
internal fun TokenMedallion(symbol: String, modifier: Modifier = Modifier, size: Dp = 36.dp) {
    val upper = symbol.uppercase()
    val (drawable, borderBrush, tint, bg) = when {
        upper.contains("ZEC") -> MedallionStyle(
            R.drawable.zigs_zec,
            Brush.linearGradient(listOf(Color(0xFFF4B728), Color(0x998C6214))),
            Color(0xFFF7CA5C),
            Color(0xFF1A1508),
        )
        upper.contains("SOL") -> MedallionStyle(
            R.drawable.zigs_sol,
            Brush.linearGradient(listOf(Color(0xFFECE4FD), Color(0xFFCFE6E4))),
            Color(0xFFCFE6E4),
            Color(0xFF11121A),
        )
        else -> MedallionStyle(
            R.drawable.zigs_usdc,
            Brush.linearGradient(listOf(Color(0xFF3E8BFF), Color(0x992056A8))),
            Color(0xFF7CB4FF),
            Color(0xFF0D1522),
        )
    }
    Box(
        modifier
            .size(size)
            .clip(CircleShape)
            .background(bg)
            .border(1.2.dp, borderBrush, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Glyph(drawable, tint = tint)
    }
}

private data class MedallionStyle(val drawable: Int, val border: Brush, val tint: Color, val bg: Color)

@Composable
internal fun SceneBanner(
    asset: String,
    kicker: String,
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
) {
    WalletPanel(modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth()) {
            BrandImage(asset, Modifier.matchParentSize().alpha(0.32f), ContentScale.Crop)
            Box(
                Modifier
                    .matchParentSize()
                    .background(
                        Brush.horizontalGradient(
                            listOf(Color(0xEA09090D), Color(0xB809090D), Color(0x4409090D)),
                        ),
                    ),
            )
            Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TrackedKicker(kicker)
                Text(title, style = MaterialTheme.typography.titleMedium, color = Color(0xFFF4F3F0))
                QuietText(subtitle)
            }
        }
    }
}

@Composable
internal fun EmbossedZebraFooter(modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Brush.verticalGradient(listOf(Color(0xFF191922), Color(0xFF0C0C11))))
                .border(1.dp, Color(0x2EFFFFFF), RoundedCornerShape(14.dp)),
            contentAlignment = Alignment.Center,
        ) {
            BrandImage("rail-zebra.png", Modifier.size(26.dp).alpha(0.85f), tint = Color(0xFFECE4FD))
        }
        Text(
            "ZIGS · PRIVATE MULTISIG NEOBANK",
            fontFamily = FontFamily.Monospace,
            fontSize = 10.sp,
            letterSpacing = 1.6.sp,
            color = Color(0xFF7B7A88),
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
internal fun AnimatedCheckmarkRing(
    visible: Boolean = true,
    color: Color = Color(0xFFCFE6E4),
    size: Dp = 44.dp,
    modifier: Modifier = Modifier,
) {
    val reduced = rememberReducedMotion()
    val progress = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(visible, reduced) {
        if (!visible) return@LaunchedEffect
        if (reduced) progress.snapTo(1f)
        else {
            progress.snapTo(0f)
            progress.animateTo(1f, tween(520, easing = FastOutSlowInEasing))
        }
    }
    Canvas(modifier.size(size)) {
        val strokeW = 2.6.dp.toPx()
        drawCircle(color = color.copy(alpha = 0.16f), radius = this.size.minDimension / 2f)
        drawCircle(color = color, radius = (this.size.minDimension - strokeW) / 2f, style = Stroke(width = strokeW))
        val path = Path().apply {
            moveTo(this@Canvas.size.width * 0.28f, this@Canvas.size.height * 0.52f)
            lineTo(this@Canvas.size.width * 0.45f, this@Canvas.size.height * 0.68f)
            lineTo(this@Canvas.size.width * 0.74f, this@Canvas.size.height * 0.36f)
        }
        val out = Path()
        val measure = PathMeasure()
        measure.setPath(path, false)
        measure.getSegment(0f, measure.length * progress.value, out, true)
        drawPath(out, color = color, style = Stroke(width = strokeW, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}
