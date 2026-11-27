import { useLayoutEffect, useRef } from "react";
import { MotionConfig } from "motion/react";

export function ZigsMotionProvider({ children }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function ZigsSurface({
  as: Surface = "div", children, className = "", motion, direction, navigationKey, ...props
}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (navigationKey != null) motion?.navigate(ref.current, direction);
  }, [motion, direction, navigationKey]);
  return <Surface {...props} ref={ref} className={`page-view ${className}`}>{children}</Surface>;
}

export function ZigsSheetTransition({ as: Sheet = "dialog", children, ...props }) {
  return <Sheet {...props} data-motion-sheet="">{children}</Sheet>;
}

export function ZigsCopyFeedback({ copyIcon, checkIcon }) {
  return <>
    <span aria-hidden="true" data-motion-copy-icon="">{copyIcon}</span>
    <span aria-hidden="true" data-motion-copy-check="">{checkIcon}</span>
  </>;
}

export function ZigsStatusPulse({ children, mark, approved, observed, motion, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (approved) motion?.confirmApproval(ref.current, { observed });
    else ref.current?.removeAttribute("data-motion-approved");
  }, [approved, observed, motion]);
  return <span {...props}>
    {mark && <span ref={ref} aria-hidden="true" data-motion-mark="">{mark}</span>}
    {children}
  </span>;
}

export function ZigsStaggerList({ as: List = "ul", milestone = false, children, ...props }) {
  return <List {...props} data-motion-list={milestone ? "milestone" : ""}>{children}</List>;
}

export function ZigsNumberReveal({ children, ...props }) {
  return <span {...props} data-motion-static="">{children}</span>;
}
