// endMachine.tsx
// copyright (c) 2025-present Henrik Bechmann, Toronto, Licence: MIT

// The end state of a list, declared as one record with one writer.
//
// Each end of the data is in one of four states (EndRegion): 'away' (nothing is known of the data's end there),
// 'known' (the host answered empty there, or failed to answer, and the viewport has not reached it), 'standing' (the
// viewport has reached the known end, and the list is stabilized on a mark there) and 'asking' (the host is asked
// there again, on the mark: by a gesture past it, or by the host's own call of its fill). The viewport does at most one
// thing at an end (EndActivity): 'past' (it stands past the mark, with the gesture's clock running or an elastic
// stretch out), 'returning' (it is being brought back to the mark, by a slide of the axis) or 'held' (scrolling is
// held there).
//
// The tie between the two: an activity belongs to an end that is standing or asking, and a hold needs it standing,
// unless it holds the scroll the last finger left as it lifted (lifted); an end that leaves these ends the activity
// it owns.
//
// An end takes the user's input only while it stands (takesInput). How the viewport hears that input follows the
// record: where a step changes whether an end takes input, the writer says so in that step (the input follower).
//
// The record is replaced, never edited. stepEndMachine is a pure function of a state and an event: it reads no clock
// and no DOM, and it returns the state it was given where the event changes nothing. The writer's tell is the one
// place the record is assigned, and it does not wait.
//
// The declaration runs beside the fields the scroller acts on (the end state and the hold in useIntersections, the
// fill's end memory in useCells): each of their writes is told here as the event that causes it. The scroller reads
// the record through the readings at the foot of this file, and no other way: whether an end is known, standing or
// asking, its reason and its mark; whether an end takes input; whether scrolling is held at an end; whether a
// gesture's clock runs at an end, or a slide back; an end's stretch; whether a reading is owed; and, where the
// viewport comes to rest, whether anything is under way. The fields keep one activity, as the record does: what the
// record stops naming is ended in them in that step (the follower, below), and a gesture's clock is started only
// where the record names it.
//
// What is being fetched at an end (EndFetch) is told here by the fill, where it changes: placeholders standing at the
// end, an ask out toward it, and the end's own ask waiting. The scroller reads whether a fetch is open at an end from
// the record (isFetchOpen), as it reads the rest.
//
// An end's elastic stretch (EndStretch) is kept here and nowhere else: the elastic adds a pull's figures up from one
// scroll to the next, tells each reading, and measures the next from what the record holds. It is kept for the end
// and not on the activity: a pull under a pixel draws nothing and is no activity (isOut reads the end at rest
// through it), and a pull made beside a return or a hold is not the activity the record names.
//
// A reading of the viewport that is owed at an end (EndOwed) is kept here and nowhere else. The record holds one
// activity, so a clock it is told to arm beside a return or a hold is not armed, and a past whose place another
// activity takes has its clock stopped: the reading that clock was to end in is owed at its end, with the ask the
// clock carried. A return that was started and is stopped leaves its end owed too, and so does a mark carried with
// its rows ('carried'). What is owed is taken where the ends are read again ('reread'). While scrolling is held the
// held end is read by a reading of its own ('holdRead'), which takes what that end was owed, and the other end is read
// by nothing: what it is owed stays owed until the hold has ended.
//
// A hold is the record's from its first step to its last. It is taken at one place, on one kind of event (a reading in
// flight that finds the viewport on or past an end's mark: 'scrolled', 'arrival'), at an end that stands, or, where
// the scroll runs on after the last finger has lifted, at one that stands or is asked again. It is ended by one
// list: the tie, a finger landing ('touched'), a pull begun at the held end ('pulled'), a wheel away from it
// ('wheeled'), a reading of the held end that finds the viewport short of its rows or the hold's clock run out
// ('holdRead'), and the unmount ('unmounted'). Where the viewport was short of an end's rest (EndFromShort) is kept
// here for that judgement, and told by one event ('restRead').
//
// Rows that take the cell of an end that carries a mark, and rows answered to that end's own ask, leave the leaving
// owed (leaveOwed). They are told from a fill that is part way through its change to the list, where the viewport is
// not read: the leaving made when the fill is done reads it, and tells that it has ('left').

export type End = 'head' | 'tail'

export type EndReason = 'end' | 'failed'

export type EndRegion =
    | { at: 'away' }
    | { at: 'known', why: EndReason }
    | { at: 'standing', mark: number, why: EndReason }
    | { at: 'asking', mark: number, by: 'gesture' }
    | { at: 'asking', mark: number, by: 'host', why: EndReason }

export type EndActivity =
    | { at: 'idle' }
    | { at: 'past', end: End, clock: boolean, ask: boolean }
    | { at: 'returning', end: End, target: number | null }
    | { at: 'held', end: End, lifted?: true }

// An end's elastic stretch: what a pull past the mark has travelled there, and what of that is drawn
export type EndStretch = { travel: number, drawn: number }

// What an end is owed: nothing, a reading of the viewport against its mark, or that reading with the ask of the clock
// it stands in for
export type EndOwed = 'none' | 'reading' | 'ask'

// What is being fetched at an end: placeholders stand there, for rows that are asked for or about to be; an ask is out
// toward it; the end's own ask waits, to be made or to be answered. That ask is the one a gesture past the mark makes
// with placeholders on: it stands none, and is made on the row at the end
export type EndFetch = { placeholders: boolean, out: boolean, waiting: boolean }

// Where the scroll that next reaches an end's mark comes from: the viewport was read short of its rest there, or the
// end was entered in flight, and it has not been read at rest there since. One event writes it ('restRead'), and an
// end that carries no mark has none
export type EndFromShort = { head: boolean, tail: boolean }

export type EndMachineState = {
    head: EndRegion, tail: EndRegion, activity: EndActivity,
    stretch: { head: EndStretch, tail: EndStretch }, owed: { head: EndOwed, tail: EndOwed },
    fetch: { head: EndFetch, tail: EndFetch }, leaveOwed: boolean, fromShort: EndFromShort,
}

// An event carries what its site has read and the record cannot know: a mark, a reason, whether a finger is down.
// Two events are told in parts, because the scroller reads their parts in separate places.
// 'scrolled' is a reading of the viewport against an end's mark: whether it stands past the mark and the gesture's
// clock is running ('clock'), the elastic stretch ('stretch'), what a stretch left at an end going as the other end's
// gap opens ('closed'), or a reading in flight that finds the viewport on or past the mark ('arrival'), with whether
// it is the end's entry, made while the scroll that brought the viewport there is still arriving (entered), whether
// a finger is down, and whether the last finger has lifted with no input heard since and the scroll it left still
// running (lifted): the record judges from it whether scrolling is held. 'gestureEnded' is the clock
// running out ('clock', which asks an open end again and decides the return) and the return starting, with the
// place the axis rests at ('return'). 'input' is a slide folded into what follows it, and 'returned' a slide that
// has finished. The clock's reading tells whether the clock it arms carries an ask (ask). 'reread' is both ends
// read again, each against its mark: it takes what the ends are owed. 'fetch' carries the one fact of an end's
// fetch that has changed. 'left' is the leaving made at a fill's end: it takes what the fill's tells left owed of
// it.
// 'refetched' is the host's own call of its fill, told in parts as well: the call ('called'), and the call's task
// ending with nothing asked at an end it asks ('unasked'). 'restRead' is a reading of where the viewport stands
// against an end's rest: short of it or not, and whether the reading is a scroll event's (moving), which adds to what
// was read and takes nothing back. Nobody tells the record that a hold is over. It is told what happened, and ends the
// hold itself: a finger has landed on the list ('touched'), a wheel that begins a gesture was taken at an end
// ('pulled'), a wheel has gone along the axis toward an end ('wheeled'), the held end was read under its hold, with
// whether the viewport is short of that end's rows ('holdRead': the reading that end was owed, or the hold's clock's,
// with whether it found no input in its window), the scroller is going ('unmounted').
export type EndEvent =
    | { type: 'runEnded', end: End, reason: EndReason }
    | { type: 'arrived', end: End, mark: number, enters: boolean }
    | { type: 'scrolled', end: End, read: 'clock', mark: number, past: boolean, armed: boolean, ask: boolean }
    | { type: 'scrolled', end: End, read: 'stretch', travel: number, drawn: number }
    | { type: 'scrolled', end: End, read: 'closed' }
    | { type: 'scrolled', end: End, read: 'arrival', entered: boolean, finger: boolean, lifted: boolean }
    | { type: 'input' }
    | { type: 'gestureEnded', end: End, part: 'clock', ask: boolean, finger: boolean }
    | { type: 'gestureEnded', end: End, part: 'return', target: number }
    | { type: 'answered', end: End, outcome: 'rows' | 'none' | 'failed' }
    | { type: 'invalidated', end: End, cause?: 'rows' | 'placeholders' }
    | { type: 'refetched', end: End, part: 'called' | 'unasked' }
    | { type: 'fetch', end: End, placeholders?: boolean, out?: boolean, waiting?: boolean }
    | { type: 'returned' }
    | { type: 'restRead', end: End, short: boolean, moving: boolean }
    | { type: 'touched' }
    | { type: 'pulled', end: End }
    | { type: 'wheeled', toward: End }
    | { type: 'holdRead', read: 'owed', short: boolean }
    | { type: 'holdRead', read: 'clock', short: boolean, quiet: boolean }
    | { type: 'unmounted' }
    | { type: 'resized', end: End, mark: number }
    | { type: 'measured', end: End, mark: number }
    | { type: 'shifted', delta: number }
    | { type: 'carried', end: End, by: number }
    | { type: 'reread' }
    | { type: 'left' }

const AWAY: EndRegion = { at: 'away' }

const IDLE: EndActivity = { at: 'idle' }

const STILL: EndStretch = { travel: 0, drawn: 0 }

const NOTHING_OWED: EndMachineState['owed'] = { head: 'none', tail: 'none' }

const NO_FETCH: EndFetch = { placeholders: false, out: false, waiting: false }

const FROM_REST: EndFromShort = { head: false, tail: false }

export const END_MACHINE_INITIAL: EndMachineState = {
    head: AWAY, tail: AWAY, activity: IDLE, stretch: { head: STILL, tail: STILL }, owed: NOTHING_OWED,
    fetch: { head: NO_FETCH, tail: NO_FETCH }, leaveOwed: false, fromShort: FROM_REST,
}

const ownsActivity = (region: EndRegion) => (region.at == 'standing') || (region.at == 'asking')

// An end takes the user's input only while it stands: the viewport rests at an end whose host has said there is no
// more, so no rows are waited for there, and an input taken there holds nothing back. An end that is asked again
// takes none, whoever asks: rows may be on their way to it
const takesInput = (region: EndRegion) => region.at == 'standing'

// the tie: what is left of an activity once its end has moved
const tieActivity = (head: EndRegion, tail: EndRegion, activity: EndActivity): EndActivity => {

    if (activity.at == 'idle') return activity

    const region = (activity.end == 'head') ? head : tail

    if (!ownsActivity(region)) return IDLE

    // the hold of the scroll the last finger left as it lifted stands while its end is asked again as well, whoever
    // asks: the end keeps its mark while it is asked, and rows that answer take the end, and the hold with it
    if ((activity.at == 'held') && activity.lifted) return activity

    // every other hold needs its end standing. A return does not: the gesture's end asks an open end again and starts
    // the slide back in one task, and the host's own fill asks an end a slide may be running at. The end keeps its
    // mark while it is asked, so the slide stands there as it does at a standing end; rows that answer take the end,
    // and the slide
    return ((activity.at == 'held') && (region.at != 'standing')) ? IDLE : activity

}

// a standing or asking end on a mark of its own: the same record where the mark has not moved
const markedAt = (region: EndRegion, mark: number): EndRegion =>
    (!ownsActivity(region) || ((region as any).mark === mark)) ? region : { ...region, mark } as EndRegion

// an elastic stretch is out where a gap is drawn: a pull under a pixel leaves travel with nothing drawn, or with a
// drawn below zero, and the end is at rest
const isOut = (drawn: number) => drawn > 0

// the clock of a gesture past an end has stopped, and its ask with it: what is left is the stretch, or nothing
const clockStopped = (activity: EndActivity, end: End, stretch: EndMachineState['stretch']): EndActivity => {

    if ((activity.at != 'past') || (activity.end != end) || !activity.clock) return activity

    return isOut(stretch[end].drawn) ? { ...activity, clock: false, ask: false } : IDLE

}

export const stepEndMachine = (state: EndMachineState, event: EndEvent): EndMachineState => {

    let { head, tail, activity, stretch, owed, fetch, leaveOwed, fromShort } = state

    const
        regionAt = (end: End) => (end == 'head') ? head : tail,
        setRegion = (end: End, region: EndRegion) => {
            if (end == 'head') head = region
            else tail = region
        },
        // an ask that is owed stays owed until the reading is taken: a reading with none does not take its place
        owe = (end: End, ask: boolean) => {

            const what: EndOwed = (ask || (owed[end] == 'ask')) ? 'ask' : 'reading'

            if (owed[end] != what) owed = { ...owed, [end]: what }

        },
        setFetch = (end: End, placeholders: boolean, out: boolean, waiting: boolean) => {

            const was = fetch[end]

            if ((was.placeholders != placeholders) || (was.out != out) || (was.waiting != waiting)) {
                fetch = { ...fetch, [end]: { placeholders, out, waiting } }
            }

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

        // the viewport is at an end whose data has ended: the end stands, on the mark it is found at (enters says
        // the scroller found the end not its own and read the mark anew). No hold is taken here: an entry made in
        // flight tells the reading that takes one, as a scroll event does ('arrival')
        case 'arrived': {

            const { end, mark } = event, region = regionAt(end)

            if (region.at == 'away') setRegion(end, { at: 'standing', mark, why: 'end' })
            else if (region.at == 'known') setRegion(end, { at: 'standing', mark, why: region.why })
            else setRegion(end, markedAt(region, mark))

            break

        }

        case 'scrolled': {

            const { end } = event

            if (event.read == 'clock') {

                const { mark, past, armed, ask } = event

                setRegion(end, markedAt(regionAt(end), mark))

                if (!past) {

                    // at the mark or inside it. A return that was decided and has not started has nothing to return
                    if ((activity.at == 'returning') && (activity.end == end) && (activity.target === null)) activity = IDLE
                    else activity = clockStopped(activity, end, stretch)

                } else if (!armed) {

                    // past the mark with the gesture over: the return that follows is told by its own part
                    activity = clockStopped(activity, end, stretch)

                } else if ((activity.at == 'past') && (activity.end == end)) {

                    // the clock runs on with the ask of the reading that armed it last
                    if (!activity.clock || (activity.ask != ask)) activity = { ...activity, clock: true, ask }

                } else if ((activity.at == 'idle') || (activity.at == 'past')) {

                    activity = { at: 'past', end, clock: true, ask }

                }

            } else if (event.read == 'stretch') {

                const { travel, drawn } = event, was = stretch[end], stretched = isOut(drawn)

                if ((was.travel !== travel) || (was.drawn !== drawn)) stretch = { ...stretch, [end]: { travel, drawn } }

                if ((activity.at == 'past') && (activity.end == end)) {

                    if (!stretched && !activity.clock) activity = IDLE

                } else if (stretched && ((activity.at == 'idle') || (activity.at == 'past'))) {

                    activity = { at: 'past', end, clock: false, ask: false }

                }

            } else if (event.read == 'closed') {

                // what a stretch left between pixels here is no activity, and no activity's ending takes it: it goes
                // as the other end's gap opens
                const was = stretch[end]

                if (was.travel || was.drawn) stretch = { ...stretch, [end]: STILL }

            } else if ((activity.at != 'held') && event.lifted && !event.finger && ownsActivity(regionAt(end))) {

                // The scroll that runs on after the last finger has lifted is a momentum wherever it began, the one
                // a pull leaves among them, and it is held at an end that stands or is asked again. Rows that answer
                // an ask are laid at the mark, and a momentum that has gone out past the mark does not reach them:
                // unheld, it carries the viewport out over nothing for as long as it runs. The hold says what it
                // holds (lifted), and stands while its end is asked (the tie). An end the rows have not come to
                // (away, known) holds nothing
                activity = { at: 'held', end, lifted: true }

            } else if ((activity.at != 'held') && (regionAt(end).at == 'standing') && !stretch[end].travel && !event.finger &&
                (event.entered || fromShort[end])) {

                // Every other scroll is held where a reading in flight has found the viewport on or past the mark of
                // an end that stands, and the scroll came to the end and did not begin at it. The end was entered
                // under that scroll (entered), or the viewport has been short of the end's rest since it last rested
                // there. A hold that stands stays where it was taken, at this end or the other; no hold is taken
                // while a finger is down, since the scroll is the finger's and not a momentum, nor here over a
                // stretch that has travel, which is a pull. These two are the only places scrolling comes to be held
                activity = { at: 'held', end }

            }

            break

        }

        // a slide is folded into what follows it: an input taken at its end, a wheel, a touch's start
        case 'input':
        // the slide has finished. Either ends a return that has started; one that is decided and not started has no
        // slide to fold or to finish
        case 'returned': {

            if ((activity.at == 'returning') && (activity.target !== null)) activity = IDLE

            break

        }

        case 'gestureEnded': {

            const { end } = event, region = regionAt(end)

            if (event.part == 'clock') {

                // the clock has run out. A standing end the gesture asks is asked again, and the return to its mark
                // is decided with it, in this one step, unless a finger is down or scrolling is held. A finger down
                // ends a return that was decided and has not started
                const asks = event.ask && (region.at == 'standing')

                if (asks) setRegion(end, { at: 'asking', mark: (region as any).mark, by: 'gesture' })

                if (asks && !event.finger && (activity.at != 'held')) {
                    if ((activity.at != 'returning') || (activity.end != end)) activity = { at: 'returning', end, target: null }
                } else if (event.finger && (activity.at == 'returning') && (activity.end == end) && (activity.target === null)) {
                    activity = IDLE
                } else {
                    activity = clockStopped(activity, end, stretch)
                }

            } else if (activity.at != 'held') {

                const { target } = event

                if ((activity.at != 'returning') || (activity.end != end) || (activity.target !== target)) {
                    activity = { at: 'returning', end, target }
                }

            }

            break

        }

        // the host has answered the ask this end is making. An answer for an ask no longer made is never told
        case 'answered': {

            const { end, outcome } = event, region = regionAt(end)

            if (region.at != 'asking') break

            // rows answered to the ask of an end, which carried a mark: the leaving at the fill's end is owed as well
            if (outcome == 'rows') leaveOwed = true

            if (outcome == 'rows') setRegion(end, AWAY)
            else setRegion(end, { at: 'standing', mark: region.mark, why: (outcome == 'none') ? 'end' : 'failed' })

            break

        }

        // what was known of this end no longer holds: its row has changed, the host has reset or re-fetched, rows
        // have come there, or its ask could not be made. The record steps the same for each; rows are named as the
        // cause for the writer, which hands that end to the scroller (createEndMachine). The end's own ask was made
        // on what was known there, and waits no longer: it is answered or dropped, or the row it was made on has gone.
        // Placeholders taken out at an end ('placeholders') leave an end the host's fill asks as it is: they stood
        // for that ask, and what moves the end is the answer, told after them
        case 'invalidated': {

            const { end } = event, was = fetch[end], region = regionAt(end)

            setFetch(end, was.placeholders, was.out, false)

            if ((event.cause == 'placeholders') && (region.at == 'asking') && (region.by == 'host')) break

            // rows at an end that carried a mark: what the leaving reads of the viewport is owed to the fill's end
            if ((event.cause == 'rows') && ownsActivity(region)) leaveOwed = true

            if (region.at != 'away') setRegion(end, AWAY)

            break

        }

        // the host has called its fill ('called'): each end is asked again. An end that stands is asked on its mark,
        // as the host's, and keeps its reason; an end that is asked already stays as it is, whoever asks; what was
        // only known of an end no longer holds. The end never leaves: the fill's answer stands it again, or rows
        // take it. The call's task has ended with nothing asked at an end the host asks ('unasked'): no answer is
        // to come there, and the end stands as it stood
        case 'refetched': {

            const { end } = event, region = regionAt(end)

            if (event.part == 'unasked') {

                if ((region.at == 'asking') && (region.by == 'host')) setRegion(end, { at: 'standing', mark: region.mark, why: region.why })

                break

            }

            if (region.at == 'standing') setRegion(end, { at: 'asking', mark: region.mark, by: 'host', why: region.why })
            else if (region.at == 'known') setRegion(end, AWAY)

            break

        }

        // one fact of this end's fetch has changed: placeholders have come to stand there or the last has gone, an
        // ask toward it has gone out or come back, or the end's own ask is to be made or has been answered. That ask
        // stands no placeholders: where they come to stand, the row it was made on is the end's no longer
        case 'fetch': {

            const { end } = event, was = fetch[end]

            setFetch(end, event.placeholders ?? was.placeholders, event.out ?? was.out,
                event.placeholders ? false : (event.waiting ?? was.waiting))

            break

        }

        // the leaving has been made, at the end of a fill: what the fill's tells left owed of it is taken
        case 'left': {

            leaveOwed = false

            break

        }

        // where the viewport stands against an end's rest, read at the end's entry, at each rest, and in each scroll
        // event from where the viewport stood before that event. A reading at rest is what holds from there; a
        // scroll event's adds to it, so that a scroll in flight that has been short of the mark since its last rest
        // has come to the end however many events it takes to reach it
        case 'restRead': {

            const { end, short, moving } = event

            if (!ownsActivity(regionAt(end))) break

            const from = moving ? (fromShort[end] || short) : short

            if (fromShort[end] != from) fromShort = { ...fromShort, [end]: from }

            break

        }

        // What ends a hold is this list, and the tie below (its end no longer stands). A finger has landed on the
        // list: the list is the finger's from that event
        case 'touched':
        // the scroller is going, and nothing of a hold is left behind it
        case 'unmounted': {

            if (activity.at == 'held') activity = IDLE

            break

        }

        // a wheel that begins a gesture was taken at the held end: a new pull under the hold is heard at once
        case 'pulled': {

            if ((activity.at == 'held') && (activity.end == event.end)) activity = IDLE

            break

        }

        // a wheel along the axis: one that goes away from the held end ends the hold, offered or not. One toward
        // the held end cannot be told from momentum, and is what the hold is for
        case 'wheeled': {

            if ((activity.at == 'held') && (activity.end != event.toward)) activity = IDLE

            break

        }

        // The held end has been read under its hold: the reading it was owed (a mark that was carried with its rows
        // leaves one), and the hold's clock. A viewport short of the end's rows has rows to scroll into, and a
        // clock's reading that found no input and no scroll event in its window has no momentum left to hold: either
        // ends the hold. Otherwise the hold stands. The owed reading is taken by its own reading and not by the
        // clock's; a reading owed with an ask is a stopped pull's, and stays owed until the hold has ended. What the
        // other end is owed stays owed: nothing read it
        case 'holdRead': {

            if (activity.at != 'held') break

            if (event.short || ((event.read == 'clock') && event.quiet)) activity = IDLE
            else if ((event.read == 'owed') && (owed[activity.end] == 'reading')) owed = { ...owed, [activity.end]: 'none' }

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

        // cells that stood between an end's rows and the axis were taken out: those rows are nearer the axis by what
        // was taken, and a mark that stands there goes with them. The fill that took them out is part way through its
        // change to the list and reads no viewport, so a mark that moved has not been read against the viewport where
        // it now stands: that reading is owed at its end. An end that carries no mark has none to move, and is owed
        // nothing
        case 'carried': {

            const region = regionAt(event.end)

            setRegion(event.end, markedAt(region, (region as any).mark + event.by))

            if (event.by && ownsActivity(region)) owe(event.end, false)

            break

        }

        // both ends are read again, and what they were owed is taken with that. Not while scrolling is held: the
        // held end has a reading of its own ('holdRead') and the other end is read by nothing, so what this would
        // take stays owed until the hold has ended
        case 'reread': {

            if ((activity.at != 'held') && ((owed.head != 'none') || (owed.tail != 'none'))) owed = NOTHING_OWED

            break

        }

    }

    activity = tieActivity(head, tail, activity)

    // an end that carries no mark has no rest to have been short of
    if ((fromShort.head && !ownsActivity(head)) || (fromShort.tail && !ownsActivity(tail))) {
        fromShort = { head: fromShort.head && ownsActivity(head), tail: fromShort.tail && ownsActivity(tail) }
    }

    // a stretch goes with the activity that carried it: nothing is left at its end. Where another activity took its
    // place the end is to be read again: that reading is owed there, with the ask of the clock that was stopped
    const ended = state.activity

    if (ended.at == 'past') {

        const was = stretch[ended.end]

        if (tieActivity(head, tail, ended).at == 'idle') {

            if (was.travel || was.drawn) stretch = { ...stretch, [ended.end]: STILL }

        } else if (takesThePlaceOf(activity, ended)) {

            if (was.travel || was.drawn) stretch = { ...stretch, [ended.end]: STILL }

            owe(ended.end, ended.ask)

        }

    } else if ((ended.at == 'returning') && (ended.target !== null)) {

        // a return that had started and is stopped, with its end or by what took its place, leaves the viewport where
        // it had come to: the reading it would have ended in is owed
        if ((tieActivity(head, tail, ended).at == 'idle') || takesThePlaceOf(activity, ended)) owe(ended.end, false)

    }

    // a clock the reading armed at an end that owns it, that the record does not name: a return or a hold stands, and
    // the record holds one activity. The reading is owed at that end, with the ask the clock would have carried
    if ((event.type == 'scrolled') && (event.read == 'clock') && event.past && event.armed && ownsActivity(regionAt(event.end)) &&
        !((activity.at == 'past') && (activity.end == event.end) && activity.clock)) owe(event.end, event.ask)

    if ((head === state.head) && (tail === state.tail) && (activity === state.activity) && (stretch === state.stretch) &&
        (owed === state.owed) && (fetch === state.fetch) && (leaveOwed === state.leaveOwed) &&
        (fromShort === state.fromShort)) return state

    return { head, tail, activity, stretch, owed, fetch, leaveOwed, fromShort }

}

// one activity has taken the place of another: a different thing, or the same thing at the other end. A clock that
// stops under its stretch, and a return that is decided and then started, are one activity. And the return that begins
// at the end the viewport was past is that stretch's own ending (its clock has run out), which the scroller makes
// itself: nothing took its place
const takesThePlaceOf = (activity: EndActivity, before: EndActivity) =>
    (activity.at != 'idle') && (before.at != 'idle') && ((activity.end != before.end) ||
        ((activity.at != before.at) && !((before.at == 'past') && (activity.at == 'returning'))))

// The ends a step stands down: each end that stood before the step (standing, or being asked again) and does not
// after it, whatever the event. An end's standing is what keeps the cradle from following the viewport there, so from
// that step the cradle is what follows the viewport at that end, and nothing tells the cradle: where the viewport is
// past the cradle, or on rows that took the place of placeholders, no observer need report again. The writer hands
// each such end to the scroller, which has the cradle read. Rows arriving at the end are no exception. The fill that
// brings them reads the viewport against the mark the end is leaving (leaveOwed), and that reading asks for no rows:
// an answer shorter than the room at its end leaves the cradle short of the viewport with nothing owed to it
export const endsStoodDown = (before: EndMachineState, after: EndMachineState): End[] =>
    (['head', 'tail'] as End[]).filter((end) => ownsActivity(before[end]) && !ownsActivity(after[end]))

// The writer follows the record. Where a step stops naming an activity, and not by the activity's own event, the
// follower is given what the record stopped naming, in that step, after the record is assigned: the scroller ends the
// thing itself there, at the one place the record is told. That is where the activity's end no longer owns it (the
// tie), and where another activity takes its place (taken): the record holds one, so what it names is all there is.
// An end left because rows took its cell is handed over in the same step, before the follower: a mark the scroller
// kept there was measured before those rows, and goes at the one place the record is told. An end stood down is
// handed over before those (endsStoodDown). And before any of them, where the step changes whether an end takes the
// user's input, the input follower is called: the scroller changes how the viewport hears that input there, in the
// task that moved the record, so no input is heard in between as the record no longer has it. Last, where the step
// changes which end scrolling is held at, or whether it is held, the hold's follower is called: what a hold does to
// the viewport is a projection of the record, begun and undone in the step that takes the hold and the step that
// ends it, whatever ended it
export const createEndMachine = () => {

    let state = END_MACHINE_INITIAL
    let inputFollower: (() => void) | null = null
    let follower: ((ended: EndActivity, taken: boolean) => void) | null = null
    let rowsFollower: ((end: End) => void) | null = null
    let standDownFollower: ((end: End) => void) | null = null
    let holdFollower: (() => void) | null = null

    return {
        tell: (event: EndEvent) => {

            const before = state, { activity } = state

            state = stepEndMachine(state, event)

            const after = state

            if (inputFollower && (anEndTakesInput(before) != anEndTakesInput(state))) inputFollower()

            if (standDownFollower) endsStoodDown(before, state).forEach(standDownFollower)

            if (rowsFollower && (event.type == 'invalidated') && (event.cause == 'rows')) rowsFollower(event.end)

            if (follower && (activity.at != 'idle')) {

                if (tieActivity(state.head, state.tail, activity).at == 'idle') follower(activity, false)
                else if (takesThePlaceOf(state.activity, activity)) follower(activity, true)

            }

            if (holdFollower && (endHeld(before) != endHeld(after))) holdFollower()

        },
        read: () => state,
        follow: (fn: (ended: EndActivity, taken: boolean) => void, rows: (end: End) => void, stoodDown: (end: End) => void, input: () => void,
            hold: () => void) => {
            follower = fn
            rowsFollower = rows
            standDownFollower = stoodDown
            inputFollower = input
            holdFollower = hold
        },
    }

}

// The scroller's readings of the record. An end is known where the data's end is known there, reached or not, and
// not while it is being asked again.

export const isEndKnown = (state: EndMachineState, end: End) => (state[end].at == 'known') || (state[end].at == 'standing')

export const isEndStanding = (state: EndMachineState, end: End) => state[end].at == 'standing'

export const isEndAsking = (state: EndMachineState, end: End) => state[end].at == 'asking'

// whose ask an end that is asked again carries: a gesture's, past the mark, or the host's own fill's
export const endAskedBy = (state: EndMachineState, end: End): 'gesture' | 'host' | null => {

    const region = state[end]

    return (region.at == 'asking') ? region.by : null

}

export const endReasonAt = (state: EndMachineState, end: End): EndReason | null => {

    const region = state[end]

    return ((region.at == 'known') || (region.at == 'standing')) ? region.why : null

}

export const endMarkAt = (state: EndMachineState, end: End): number | null => {

    const region = state[end]

    return ((region.at == 'standing') || (region.at == 'asking')) ? region.mark : null

}

// an end takes the user's input: a wheel or a finger's move that starts on its mark and goes outward is cancelled
// there, and drawn as a stretch
export const endTakesInput = (state: EndMachineState, end: End) => takesInput(state[end])

// one end or the other takes input: the viewport hears a wheel and a finger's move so that it can cancel them
export const anEndTakesInput = (state: EndMachineState) => takesInput(state.head) || takesInput(state.tail)

// what a pull past an end has travelled, and what of that is drawn
export const endStretchAt = (state: EndMachineState, end: End): EndStretch => state.stretch[end]

// The activity's readings. Scrolling is held at an end

export const isEndHeld = (state: EndMachineState, end: End) => (state.activity.at == 'held') && (state.activity.end == end)

// the end scrolling is held at: one viewport has one hold
export const endHeld = (state: EndMachineState): End | null => (state.activity.at == 'held') ? state.activity.end : null

// the activity is an end's own: a gesture's clock or a stretch there, a return to its mark, or a hold at it
export const isEndActive = (state: EndMachineState, end: End) => (state.activity.at != 'idle') && (state.activity.end == end)

// a slide of the axis is bringing an end's content back to its mark: one that has started. A return that is decided
// and not started is no slide yet
export const isEndSliding = (state: EndMachineState, end: End) =>
    (state.activity.at == 'returning') && (state.activity.end == end) && (state.activity.target !== null)

// a gesture's clock runs at an end: the viewport is past the mark there, and the wait for its input to fade has begun
export const isEndClockRunning = (state: EndMachineState, end: End) =>
    (state.activity.at == 'past') && (state.activity.end == end) && state.activity.clock

// nothing is under way at either end: no gesture's clock and no stretch, no return, no hold
export const isIdle = (state: EndMachineState) => state.activity.at == 'idle'

// a reading of the viewport is owed at an end, the head's or the tail's
export const isReadingOwed = (state: EndMachineState) => (state.owed.head != 'none') || (state.owed.tail != 'none')

// a reading is owed at this end
export const isReadingOwedAt = (state: EndMachineState, end: End) => state.owed[end] != 'none'

// the reading owed at an end carries an ask: the ask of the clock that was stopped or refused there
export const isAskOwed = (state: EndMachineState, end: End) => state.owed[end] == 'ask'

// rows have taken the cell of an end that carried a mark, and the leaving that reads the viewport is still to be made
export const isLeaveOwed = (state: EndMachineState) => state.leaveOwed

// a fetch is open at an end: rows may yet come there, or an answer that says none will
export const isFetchOpen = (state: EndMachineState, end: End) => {

    const { placeholders, out, waiting } = state.fetch[end]

    return placeholders || out || waiting

}
