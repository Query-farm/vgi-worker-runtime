import type { ByteSink } from "@query-farm/vgi-rpc";
export interface Channel {
    i32: Int32Array;
    u8: Uint8Array;
    base: number;
    nSlots: number;
    ringCap: number;
    slotStride: number;
    slotsOff: number;
}
export declare function openChannel(buffer: SharedArrayBuffer, offset: number): Channel;
export type ServeFn = (readable: ReadableStream<Uint8Array>, writable: ByteSink) => Promise<void>;
export declare function serveSlotForever(ch: Channel, slot: number, serve: ServeFn): Promise<void>;
export declare function serveChannel(ch: Channel, serve: ServeFn): void;
