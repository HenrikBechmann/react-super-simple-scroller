// endMachine.tsx
// copyright (c) 2025-present Henrik Bechmann, Toronto, Licence: MIT

// The end state of a list, declared as one record with one writer.
//
// Each end of the data is in one of four states (EndRegion): 'away' (nothing is known of the data's end there),
// 'known' (the host answered empty there, or failed to answer, and the viewport has not reached it), 'standing' (the
// viewport has reached the known end, and the list is stabilized on a mark there) and 'asking' (a gesture past the
// mark has asked the host again). The viewport does at most one thing at an end (EndActivity): 'past' (it stands past
// the mark, with the gesture's clock running or an elastic stretch out), 'returning' (it is being brought back to the
// mark, by a glide of the scroll position or a slide of the axis) or 'held' (scrolling is held there).
//
// The tie between the two: an activity belongs to an end that is standing or asking; a hold and a slide need it
// standing; an end that leaves standing or asking ends the activity it owns.
//
// The record is replaced, never edited. stepEndMachine is a pure function of a state and an event: it reads no clock
// and no DOM, and it returns the state it was given where the event changes nothing. The writer's tell is the one
// place the record is assigned, and it does not wait.
//
// The declaration runs beside the fields the scroller acts on (the end state and the hold in useIntersections, the
// fill's end memory in useCells): each of their writes is told here as the event that causes it. The scroller reads
// the record through the readings at the foot of this file, and no other way: whether an end is known, standing or
// asking, its reason and its mark; whether scrolling is held at an end; whether a gesture's clock runs at an end, or
// a slide back; whether a glide is out, and to where; and, where the viewport comes to rest, whether anything is
// under way. The fields keep one activity, as the record does: what the record stops naming is ended in them in that
// step (the follower, below), and a gesture's clock is started only where the record names it. Two things the
// scroller still reads from the fields. Whether an end stands through a fetch that is open there: the record has no
// cell for a fetch. And a pull's own figures, what it has travelled and what of that is drawn. The elastic adds them
// up from one scroll to the next, and the record keeps them only while it names that pull: it names none under a
// pixel, which draws nothing (isOut reads the end at rest through it), and none made beside a return or a hold,
// which it goes on naming.

export type End = 'head' | 'tail'

export type EndReason = 'end' | 'failed'

export type EndRegion =
    | { at: 'away' }
    | { at: 'known', why: EndReason }
    | { at: 'standing', mark: number, why: EndReason }
    | { at: 'asking', mark: number, why: EndReason }

export type EndActivity =
    | { at: 'idle' }
    | { at: 'past', end: End, clock: boolean, travel: number, drawn: number }
    | { at: 'returning', end: End, way: 'glide' | 'slide', target: number | null }
    | { at: 'held', end: End }

export type EndMachineState = { head: EndRegion, tail: EndRegion, activity: EndActivity }

// An event carries what its site has read and the record cannot know: a mark, a reason, whether input is recent,
// whether a finger is down. Two events are told in parts, because the scroller reads their parts in separate places.
// 'scrolled' is a reading of the viewport against an end's mark: whether it stands past the mark and the gesture's
// clock is running ('clock'), the elastic stretch ('stretch'), or an arrival that holds the scrolling at a fixed end
// ('arrival'). 'gestureEnded' is the clock running out ('clock', which asks an open end again and decides the return)
// and the return starting ('return').
export type EndEvent =
    | { type: 'runEnded', end: End, reason: EndReason }
    | { type: 'arrived', end: End, mark: number, enters: boolean, inputRecent: boolean, finger: boolean }
    | { type: 'scrolled', end: End, read: 'clock', mark: number, past: boolean, armed: boolean }
    | { type: 'scrolled', end: End, read: 'stretch', travel: number, drawn: number }
    | { type: 'scrolled', end: End, read: 'arrival' }
    | { type: 'input', way: 'glide' | 'slide' }
    | { type: 'gestureEnded', end: End, part: 'clock', ask: boolean, finger: boolean }
    | { type: 'gestureEnded', end: End, part: 'return', way: 'glide' | 'slide', target: number }
    | { type: 'answered', end: End, outcome: 'rows' | 'none' | 'failed' }
    | { type: 'invalidated', end: End }
    | { type: 'returned', way: 'glide' | 'slide' }
    | { type: 'holdReleased' }
    | { type: 'resized', end: End, mark: number }
    | { type: 'measured', end: End, mark: number }
    | { type: 'shifted', delta: number }

const AWAY: EndRegion = { at: 'away' }

const IDLE: EndActivity = { at: 'idle' }

export const END_MACHINE_INITIAL: EndMachineState = { head: AWAY, tail: AWAY, activity: IDLE }

const ownsActivity = (region: EndRegion) => (region.at == 'standing') || (region.at == 'asking')

// the tie: what is left of an activity once its end has moved
const tieActivity = (head: EndRegion, tail: EndRegion, activity: EndActivity): EndActivity => {

    if (activity.at == 'idle') return activity

    const region = (activity.end == 'head') ? head : tail

    if (!ownsActivity(region)) return IDLE

    const needsStanding = (activity.at == 'held') || ((activity.at == 'returning') && (activity.way == 'slide'))

    return (needsStanding && (region.at != 'standing')) ? IDLE : activity

}

// a standing or asking end on a mark of its own: the same record where the mark has not moved
const markedAt = (region: EndRegion, mark: number): EndRegion =>
    (!ownsActivity(region) || ((region as any).mark === mark)) ? region : { ...region, mark } as EndRegion

// an elastic stretch is out where a gap is drawn: a pull under a pixel leaves travel with nothing drawn, or with a
// drawn below zero, and the end is at rest
const isOut = (drawn: number) => drawn > 0

// the clock of a gesture past an end has stopped: what is left is the stretch, or nothing
const clockStopped = (activity: EndActivity, end: End): EndActivity => {

    if ((activity.at != 'past') || (activity.end != end) || !activity.clock) return activity

    return isOut(activity.drawn) ? { ...activity, clock: false } : IDLE

}

export const stepEndMachine = (state: EndMachineState, event: EndEvent): EndMachineState => {

    let { head, tail, activity } = state

    const
        regionAt = (end: End) => (end == 'head') ? head : tail,
        setRegion = (end: End, region: EndRegion) => {
            if (end == 'head') head = region
            else tail = region
        }

    switch (event.type) {

        // the fill's end memory is set at this end: the host answered empty there, or failed to answer
        case 'runEnded': {

            const { end, reason } = event, region = regionAt(end)

            if (region.at == 'away') setRegion(end, { at: 'known', why: reason })
            else if (region.at == 'asking') setRegion(end, { at: 'standing', mark: region.mark, why: reason })
            else if (region.why != reason) setRegion(end, { ...region, why: reason })

            break

        }

        // the viewport is at an end whose data has ended. An entry (enters) takes the hold where input is recent,
        // unless a glide is out (one decided and not started is not) or a finger is down. A hold that stands stays
        // where the input took it, at this end or the other: an answer is not input, and does not aim the hold
        // again. An end found on a mark it kept takes nothing
        case 'arrived': {

            const { end, mark, enters, inputRecent, finger } = event, region = regionAt(end)

            if (region.at == 'away') setRegion(end, { at: 'standing', mark, why: 'end' })
            else if (region.at == 'known') setRegion(end, { at: 'standing', mark, why: region.why })
            else setRegion(end, markedAt(region, mark))

            const gliding = (activity.at == 'returning') && (activity.way == 'glide') && (activity.target !== null)

            if (enters && !gliding && !finger && inputRecent && (activity.at != 'held')) activity = { at: 'held', end }

            break

        }

        case 'scrolled': {

            const { end } = event

            if (event.read == 'clock') {

                const { mark, past, armed } = event

                setRegion(end, markedAt(regionAt(end), mark))

                if (!past) {

                    // at the mark or inside it. A return that was decided and has not started has nothing to return
                    if ((activity.at == 'returning') && (activity.end == end) && (activity.target === null)) activity = IDLE
                    else activity = clockStopped(activity, end)

                } else if (!armed) {

                    // past the mark with the gesture over: the return that follows is told by its own part
                    activity = clockStopped(activity, end)

                } else if ((activity.at == 'past') && (activity.end == end)) {

                    if (!activity.clock) activity = { ...activity, clock: true }

                } else if ((activity.at == 'idle') || (activity.at == 'past')) {

                    activity = { at: 'past', end, clock: true, travel: 0, drawn: 0 }

                }

            } else if (event.read == 'stretch') {

                const { travel, drawn } = event, stretched = isOut(drawn)

                if ((activity.at == 'past') && (activity.end == end)) {

                    if (!stretched && !activity.clock) activity = IDLE
                    else if ((activity.travel !== travel) || (activity.drawn !== drawn)) activity = { ...activity, travel, drawn }

                } else if (stretched && ((activity.at == 'idle') || (activity.at == 'past'))) {

                    activity = { at: 'past', end, clock: false, travel, drawn }

                }

            } else if ((activity.at != 'held') || (activity.end != end)) {

                activity = { at: 'held', end }

            }

            break

        }

        // a wheel, or a touch's start, stops the return of its way; so does a slide folded into what follows it
        case 'input':
        // the return of its way is over: scrolling has ended after a glide, or a slide has finished
        case 'returned': {

            if ((activity.at == 'returning') && (activity.way == event.way)) activity = IDLE

            break

        }

        case 'gestureEnded': {

            const { end } = event, region = regionAt(end)

            if (event.part == 'clock') {

                // the clock has run out. A standing end the gesture asks is asked again, and the return to its mark
                // is decided with it, in this one step, unless a finger is down or scrolling is held. A finger down
                // ends a return that was decided and has not started
                const asks = event.ask && (region.at == 'standing')

                if (asks) setRegion(end, { at: 'asking', mark: (region as any).mark, why: (region as any).why })

                if (asks && !event.finger && (activity.at != 'held')) {
                    if ((activity.at != 'returning') || (activity.end != end)) activity = { at: 'returning', end, way: 'glide', target: null }
                } else if (event.finger && (activity.at == 'returning') && (activity.end == end) && (activity.target === null)) {
                    activity = IDLE
                } else {
                    activity = clockStopped(activity, end)
                }

            } else if (activity.at != 'held') {

                const { way, target } = event

                if ((activity.at != 'returning') || (activity.end != end) || (activity.way != way) || (activity.target !== target)) {
                    activity = { at: 'returning', end, way, target }
                }

            }

            break

        }

        // the host has answered the ask this end is making. An answer for an ask no longer made is never told
        case 'answered': {

            const { end, outcome } = event, region = regionAt(end)

            if (region.at != 'asking') break

            if (outcome == 'rows') setRegion(end, AWAY)
            else setRegion(end, { at: 'standing', mark: region.mark, why: (outcome == 'none') ? 'end' : 'failed' })

            break

        }

        // what was known of this end no longer holds: its row has changed, the host has reset or re-fetched, rows
        // have come there, or its ask could not be made
        case 'invalidated': {

            if (regionAt(event.end).at != 'away') setRegion(event.end, AWAY)

            break

        }

        case 'holdReleased': {

            if (activity.at == 'held') activity = IDLE

            break

        }

        // a resize has moved the bands: the end stands where it stood, on a mark read again
        case 'resized': {

            setRegion(event.end, markedAt(regionAt(event.end), event.mark))

            break

        }

        // the mark is a measurement, and nothing reports a row at the end growing: each reading of it is told, so
        // that the record's mark is the one the scroller last acted on
        case 'measured': {

            setRegion(event.end, markedAt(regionAt(event.end), event.mark))

            break

        }

        // the axis has moved under the rows: a mark is a distance from the axis, and moves with it
        case 'shifted': {

            const { delta } = event

            if (!delta) break

            if (ownsActivity(tail)) tail = markedAt(tail, (tail as any).mark - delta)
            if (ownsActivity(head)) head = markedAt(head, (head as any).mark + delta)

            break

        }

    }

    activity = tieActivity(head, tail, activity)

    if ((head === state.head) && (tail === state.tail) && (activity === state.activity)) return state

    return { head, tail, activity }

}

// one activity has taken the place of another: a different thing, or the same thing at the other end. A clock that
// stops under its stretch, a return that is decided and then started, and a glide given a new target are one activity.
// And the return that begins at the end the viewport was past is that stretch's own ending (its clock has run out),
// which the scroller makes itself: nothing took its place
const takesThePlaceOf = (activity: EndActivity, before: EndActivity) =>
    (activity.at != 'idle') && (before.at != 'idle') && ((activity.end != before.end) ||
        ((activity.at != before.at) && !((before.at == 'past') && (activity.at == 'returning'))) ||
        ((activity.at == 'returning') && (before.at == 'returning') && (activity.way != before.way)))

// The writer follows the record. Where a step stops naming an activity, and not by the activity's own event, the
// follower is given what the record stopped naming, in that step, after the record is assigned: the scroller ends the
// thing itself there, at the one place the record is told. That is where the activity's end no longer owns it (the
// tie), and where another activity takes its place (taken): the record holds one, so what it names is all there is
export const createEndMachine = () => {

    let state = END_MACHINE_INITIAL
    let follower: ((ended: EndActivity, taken: boolean) => void) | null = null

    return {
        tell: (event: EndEvent) => {

            const { activity } = state

            state = stepEndMachine(state, event)

            if (!follower || (activity.at == 'idle')) return

            if (tieActivity(state.head, state.tail, activity).at == 'idle') follower(activity, false)
            else if (takesThePlaceOf(state.activity, activity)) follower(activity, true)

        },
        read: () => state,
        follow: (fn: (ended: EndActivity, taken: boolean) => void) => {
            follower = fn
        },
    }

}

// The scroller's readings of the record. An end is known where the data's end is known there, reached or not, and
// not while it is being asked again.

export const isEndKnown = (state: EndMachineState, end: End) => (state[end].at == 'known') || (state[end].at == 'standing')

export const isEndStanding = (state: EndMachineState, end: End) => state[end].at == 'standing'

export const isEndAsking = (state: EndMachineState, end: End) => state[end].at == 'asking'

export const endReasonAt = (state: EndMachineState, end: End): EndReason | null => {

    const region = state[end]

    return ((region.at == 'known') || (region.at == 'standing')) ? region.why : null

}

export const endMarkAt = (state: EndMachineState, end: End): number | null => {

    const region = state[end]

    return ((region.at == 'standing') || (region.at == 'asking')) ? region.mark : null

}

// The activity's readings. Scrolling is held at an end. One viewport has one glide, so its reading takes no end: a glide
// is out once its scroll has been started, and a return that is decided and not started is no glide yet

export const isEndHeld = (state: EndMachineState, end: End) => (state.activity.at == 'held') && (state.activity.end == end)

export const isGliding = (state: EndMachineState) =>
    (state.activity.at == 'returning') && (state.activity.way == 'glide') && (state.activity.target !== null)

// the scroll position the glide was started to, and null where none is out
export const glideTarget = (state: EndMachineState): number | null =>
    ((state.activity.at == 'returning') && (state.activity.way == 'glide')) ? state.activity.target : null

// a slide of the axis is bringing an end's content back to its mark
export const isEndSliding = (state: EndMachineState, end: End) =>
    (state.activity.at == 'returning') && (state.activity.end == end) && (state.activity.way == 'slide')

// a gesture's clock runs at an end: the viewport is past the mark there, and the wait for its input to fade has begun
export const isEndClockRunning = (state: EndMachineState, end: End) =>
    (state.activity.at == 'past') && (state.activity.end == end) && state.activity.clock

// nothing is under way at either end: no gesture's clock and no stretch, no return, no hold
export const isIdle = (state: EndMachineState) => state.activity.at == 'idle'
