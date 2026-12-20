package app.zigs.android

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.repeatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** Touch feedback describes a gesture. Outcome feedback belongs to the result screen. */
internal object ZigsHapticGrammar {
    fun tick(view: View) = ZigsHaptics.tick(view)

    fun select(view: View) {
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK) }
    }
}

/**
 * Spring-physics morphing bottom-sheet tray (Family Wallet pattern).
 * Dynamically animates height as multi-step content changes inside the sheet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ZigsTraySheet(
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        dragHandle = { BottomSheetDefaults.DragHandle() },
    ) {
        Column(
            modifier = modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .animateContentSize(
                    animationSpec = spring(
                        dampingRatio = 0.82f,
                        stiffness = 380f,
                    ),
                ),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }
}

/** Sliding requests a review. The review screen owns validation and the next action. */
@Composable
internal fun ZigsSlideToReview(
    label: String,
    enabled: Boolean = true,
    accentColor: Color = Color(0xFFCFE6E4),
    onReview: () -> Unit,
) {
    val view = LocalView.current
    val review by rememberUpdatedState(onReview)
    val density = LocalDensity.current
    val direction = if (LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl) -1 else 1
    val thumbSize = 48.dp
    val trackHeight = 56.dp
    val pad = 4.dp

    fun requestReview() {
        ZigsHapticGrammar.select(view)
        review()
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.clearAndSetSemantics { },
        )
        BoxWithConstraints(
            Modifier.fillMaxWidth().height(trackHeight).clip(CircleShape)
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .semantics {
                    role = Role.Button
                    contentDescription = label
                    if (enabled) {
                        onClick(label = label) {
                            requestReview()
                            true
                        }
                    } else disabled()
                },
        ) {
            val distance = with(density) { (maxWidth - trackHeight).toPx().coerceAtLeast(1f) }
            var offset by remember(distance, enabled, label, direction) { mutableFloatStateOf(0f) }
            Box(Modifier.matchParentSize().drawBehind {
                val width = size.height + offset
                val start = if (direction == 1) 0f else size.width - width
                drawRect(accentColor.copy(alpha = 0.15f), Offset(start, 0f), Size(width, size.height))
            })
            Surface(
                shape = CircleShape,
                color = if (enabled) accentColor else MaterialTheme.colorScheme.outlineVariant,
                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                modifier = Modifier.align(Alignment.CenterStart).padding(start = pad)
                    .offset { IntOffset(offset.roundToInt(), 0) }.size(thumbSize)
                    .pointerInput(enabled, distance, label, direction) {
                        if (!enabled) return@pointerInput
                        var reachedThreshold = false
                        detectHorizontalDragGestures(
                            onDragStart = { reachedThreshold = false },
                            onDragCancel = { offset = 0f },
                            onDragEnd = {
                                val reached = offset >= distance * 0.86f
                                offset = 0f
                                if (reached) requestReview()
                            },
                        ) { _, delta ->
                            offset = (offset + direction * delta).coerceIn(0f, distance)
                            if (offset >= distance * 0.86f && !reachedThreshold) {
                                reachedThreshold = true
                                ZigsHapticGrammar.tick(view)
                            }
                        }
                    },
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Box(Modifier.graphicsLayer { scaleX = direction.toFloat() }) {
                        Glyph(R.drawable.zigs_chevronright, tint = Color(0xFF09090B))
                    }
                }
            }
        }
    }
}

/**
 * Phase 16: Lightweight pulsing skeleton placeholder that honors system reduced-motion settings.
 */
@Composable
internal fun ZigsSkeletonBox(
    modifier: Modifier = Modifier,
    height: androidx.compose.ui.unit.Dp = 16.dp,
    cornerRadius: androidx.compose.ui.unit.Dp = 8.dp,
) {
    val reducedMotion = rememberReducedMotion()
    val pulse = remember { Animatable(0.38f) }
    LaunchedEffect(reducedMotion) {
        pulse.snapTo(0.38f)
        if (!reducedMotion) {
            pulse.animateTo(0.58f, repeatable(4, tween(680, easing = LinearEasing), RepeatMode.Reverse))
            pulse.snapTo(0.38f)
        }
    }
    Box(
        modifier = modifier
            .height(height)
            .graphicsLayer { alpha = if (reducedMotion) 0.38f else pulse.value }
            .clip(RoundedCornerShape(cornerRadius))
            .background(MaterialTheme.colorScheme.surfaceContainerHighest),
    )
}

@Composable
internal fun ZigsSkeletonCard(lines: Int = 3) {
    WalletPanel(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (i in 0 until lines) {
                val frac = when (i) {
                    0 -> 0.45f
                    lines - 1 -> 0.7f
                    else -> 1f
                }
                ZigsSkeletonBox(
                    modifier = Modifier.fillMaxWidth(frac),
                    height = if (i == 0) 18.dp else 14.dp,
                )
            }
        }
    }
}
