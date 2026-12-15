// Types of make-profiles.mjs, for its test.
export declare const PLUGIN: string;
export declare const READY: { overlays: string; inGame: string };
export declare const DEVICES: { type: number; name: string; model: string; columns: number; rows: number }[];
export declare function uuidOf(name: string): string;
export declare function folderOf(uuid: string): string;
export declare function profileFiles(device: (typeof DEVICES)[number], folderPicture: Buffer): Record<string, string | Buffer | null>;
export declare function zip(files: Record<string, string | Buffer | null>): Buffer;
export declare function makeProfiles(folderPicture?: Buffer): Record<string, Buffer>;
export declare function writeProfiles(): number;
