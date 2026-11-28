// One clip-space triangle that covers the viewport; no matrices, no varyings.
export const FULLSCREEN_VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;
