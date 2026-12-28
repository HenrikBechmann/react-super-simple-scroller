export type End = 'head' | 'tail';
export type EndReason = 'end' | 'failed';
export type EndRegion = {
    at: 'away';
} | {
    at: 'known';
    why: EndReason;
} | {
    at: 'standing';
    mark: number;
    why: EndReason;
} | {
    at: 'asking';
    mark: number;
    by: 'gesture';
} | {
    at: 'asking';
    mark: number;
    by: 'host';
    why: EndReason;
};
export type EndActivity = {
    at: 'idle';
} | {
    at: 'past';
    end: End;
    clock: boolean;
    ask: boolean;
} | {
    at: 'returning';
    end: End;
    target: number | null;
} | {
    at: 'held';
    end: End;
    lifted?: true;
};
export type EndStretch = {
    travel: number;
    drawn: number;
};
export type EndOwed = 'none' | 'reading' | 'ask';
export type EndFetch = {
    placeholders: boolean;
    out: boolean;
    waiting: boolean;
};
export type EndFromShort = {
    head: boolean;
    tail: boolean;
};
export type EndMachineState = {
    head: EndRegion;
    tail: EndRegion;
    activity: EndActivity;
    stretch: {
        head: EndStretch;
        tail: EndStretch;
    };
    owed: {
        head: EndOwed;
        tail: EndOwed;
    };
    fetch: {
        head: EndFetch;
        tail: EndFetch;
    };
    leaveOwed: boolean;
    fromShort: EndFromShort;
};
export type EndEvent = {
    type: 'runEnded';
    end: End;
    reason: EndReason;
} | {
    type: 'arrived';
    end: End;
    mark: number;
    enters: boolean;
} | {
    type: 'scrolled';
    end: End;
    read: 'clock';
    mark: number;
    past: boolean;
    armed: boolean;
    ask: boolean;
} | {
    type: 'scrolled';
    end: End;
    read: 'stretch';
    travel: number;
    drawn: number;
} | {
    type: 'scrolled';
    end: End;
    read: 'closed';
} | {
    type: 'scrolled';
    end: End;
    read: 'arrival';
    entered: boolean;
    finger: boolean;
    lifted: boolean;
} | {
    type: 'input';
} | {
    type: 'gestureEnded';
    end: End;
    part: 'clock';
    ask: boolean;
    finger: boolean;
} | {
    type: 'gestureEnded';
    end: End;
    part: 'return';
    target: number;
} | {
    type: 'answered';
    end: End;
    outcome: 'rows' | 'none' | 'failed';
} | {
    type: 'invalidated';
    end: End;
    cause?: 'rows' | 'placeholders';
} | {
    type: 'refetched';
    end: End;
    part: 'called' | 'unasked';
} | {
    type: 'fetch';
    end: End;
    placeholders?: boolean;
    out?: boolean;
    waiting?: boolean;
} | {
    type: 'returned';
} | {
    type: 'restRead';
    end: End;
    short: boolean;
    moving: boolean;
} | {
    type: 'touched';
} | {
    type: 'pulled';
    end: End;
} | {
    type: 'wheeled';
    toward: End;
} | {
    type: 'holdRead';
    read: 'owed';
    short: boolean;
} | {
    type: 'holdRead';
    read: 'clock';
    short: boolean;
    quiet: boolean;
} | {
    type: 'unmounted';
} | {
    type: 'resized';
    end: End;
    mark: number;
} | {
    type: 'measured';
    end: End;
    mark: number;
} | {
    type: 'shifted';
    delta: number;
} | {
    type: 'carried';
    end: End;
    by: number;
} | {
    type: 'reread';
} | {
    type: 'left';
};
export declare const END_MACHINE_INITIAL: EndMachineState;
export declare const stepEndMachine: (state: EndMachineState, event: EndEvent) => EndMachineState;
export declare const endsStoodDown: (before: EndMachineState, after: EndMachineState) => End[];
export declare const createEndMachine: () => {
    tell: (event: EndEvent) => void;
    read: () => EndMachineState;
    follow: (fn: (ended: EndActivity, taken: boolean) => void, rows: (end: End) => void, stoodDown: (end: End) => void, input: () => void, hold: () => void) => void;
};
export declare const isEndKnown: (state: EndMachineState, end: End) => boolean;
export declare const isEndStanding: (state: EndMachineState, end: End) => boolean;
export declare const isEndAsking: (state: EndMachineState, end: End) => boolean;
export declare const endAskedBy: (state: EndMachineState, end: End) => "gesture" | "host" | null;
export declare const endReasonAt: (state: EndMachineState, end: End) => EndReason | null;
export declare const endMarkAt: (state: EndMachineState, end: End) => number | null;
export declare const endTakesInput: (state: EndMachineState, end: End) => boolean;
export declare const anEndTakesInput: (state: EndMachineState) => boolean;
export declare const endStretchAt: (state: EndMachineState, end: End) => EndStretch;
export declare const isEndHeld: (state: EndMachineState, end: End) => boolean;
export declare const endHeld: (state: EndMachineState) => End | null;
export declare const isEndActive: (state: EndMachineState, end: End) => boolean;
export declare const isEndSliding: (state: EndMachineState, end: End) => boolean;
export declare const isEndClockRunning: (state: EndMachineState, end: End) => boolean;
export declare const isIdle: (state: EndMachineState) => boolean;
export declare const isReadingOwed: (state: EndMachineState) => boolean;
export declare const isReadingOwedAt: (state: EndMachineState, end: End) => boolean;
export declare const isAskOwed: (state: EndMachineState, end: End) => boolean;
export declare const isLeaveOwed: (state: EndMachineState) => boolean;
export declare const isFetchOpen: (state: EndMachineState, end: End) => boolean;
