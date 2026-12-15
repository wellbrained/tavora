// Types of make-art.mjs, for its test.
export declare const OFFLINE_LOOKS: Record<"en" | "de", Record<string, unknown>>;
export declare function makeArt(): Promise<{ files: Record<string, string>; drawKey: (look: unknown) => string }>;
