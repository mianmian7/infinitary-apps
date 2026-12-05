export function upstreamConfig(file: string): Record<string, any>;
export function linuxArm64Config(x64: Record<string, any>): Record<string, any>;
export function macConfig(
  base: Record<string, any>,
  options: { version: string; arch?: "arm64" | "x64" | "universal"; target?: "dir" | "zip" },
): Record<string, any>;
export function elfMachine(bytes: Buffer): number | undefined;
