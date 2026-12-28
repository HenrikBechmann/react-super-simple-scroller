// useIntersections.tsx
// copyright (c) 2025-present Henrik Bechmann, Toronto, Licence: MIT

import React, { useCallback, useEffect, useRef } from 'react'

import { reportError, errorMessage } from './utilities'
import { isPlaceholderID } from './placeholders'
import { isEndStanding, isEndAsking, endAskedBy, endMarkAt, endTakesInput, anEndTakesInput, isEndHeld, isEndActive, isEndSliding, isIdle, isEndClockRunning, endStretchAt, isReadingOwed, isAskOwed, isFetchOpen, isLeaveOwed, endHeld, isReadingOwedAt } from './endMachine'

// The end state (below) rests the viewport's edge this far past the content's edge at the tail in variable layout, so
// that the rows' own settling there (a late image, a reflow) is absorbed in the room rather than moving the list;
// uniform layout, whose rows do not settle, has none. The head has none in either layout: its mark is the content's
// top, so the first row rests at the viewport's start. A constant of the mechanism, not a setting
const END_SLACK = 40

// The pull past an end is drawn no farther past its mark than this, or a tenth of the viewport where that is less
// (endElasticCap). A constant of the mechanism, not a setting
const END_ELASTIC_CAP = 60

// The return of an end's stretch is one slide of the transform (slideToEndMark), and this is its timing: how the
// return feels. Nothing is sequenced on it: what follows the slide waits on the slide's own end
const END_RETURN = {duration:180, easing:'ease-out'}

const useIntersections = ({

    scrollerName,

    // constants
    standardMomentumFadeRef,
    shortMomentumFadeRef,
    AXIS_START_POSITION,

    DOMManipulationQueueRef,

    orientationRef,
    layoutRef,

    // DOM elements
    viewportRef,
    headblockRef,
    leadHeadblockBandRef,
    headblockOverflowTriggerRef,
    tailblockRef,
    tailblockOverflowTriggerRef,
    leadTailblockBandRef,

    // state data
    cradleActualRef,
    cradlePotentialRef,
    headBandListRef,
    tailBandListRef,
    intersectionsMapRef,
    scrollTopRef,
    scrollLeftRef,
    axisPositionRef,
    portalIDListRef,

    // control data
    immediateIsScrollingRef,
    lastScrollEventTimeRef,
    immediateStopScrollingRef,
    holdCrossOpenRef,
    canTakeEndInputRef,
    endInputListenersRef,
    tellEnd,
    readEnd,
    followEnd,
    restoreScrollingTimeoutIDRef,

    // methods
    callbacksRef,
    setAxisPosition,
    slideAxis,
    readAxisSlide,
    assertIntersectionsDisconnect,
    requestIntersectionsConnect,
    requestIntersectionsReport,
    isIntersectionsReportOwed,
    fillCradle,
    updateCurrentAxisReferenceID,
    trimCradle,
    isEndFixed,
    markQuiet,
    isQuietAt,
    quietMarkStandsAt,
    quietReasonAt,
    refetchQuietMarks,
    clearQuietAt,
    withdrawEndAsk,
    onRunEndedRef,
    bringOutrunCradleRef,
    carryEndMarksRef,
    readEndsAtDrainRef,
    setEndIndicators,

}) => {

    const DOMManipulationQueue = DOMManipulationQueueRef.current

    // an end is entered on the observation of a crossing that a scroll caused, and an entry made under that scroll
    // takes a hold (enterEndState). Scrolling mode ends at the browser's scrollend, which an instant scroll (a
    // wheel notch, a key) sends about a millisecond after it settles, before that observation arrives, so the mode
    // alone would say the scroll was over. Input this recent is still arriving, and more may follow it within the
    // fade, which is what the mode said while the fade timer was its only end. The entry alone reads this: a scroll
    // event that brings the viewport to an end that stands is judged by the record, which reads no clock
    // (readArrival)
    const isScrollInputRecent = () =>
        immediateIsScrollingRef.current || ((performance.now() - lastScrollEventTimeRef.current) < standardMomentumFadeRef.current)

    // what the hold's follower has put on the viewport, and for which end (followHold): the hold is the record's
    const holdRef = useRef({end:null, keeper:null})

    // -------------------------[ shift measurement ]-------------------------

    // An element's span on the scroll axis from the viewport's start, read from layout as a queued task runs. The
    // observation that queued the task was taken earlier: a task ahead of it, or an answer applied since, may have
    // stood or moved bands, so a task acts on the cradle as it stands then, not as the observation saw it
    const spanFromViewportStart = (element) => {

        const
            rect = element.getBoundingClientRect(),
            viewportBounds = viewportRef.current.getBoundingClientRect()

        return (orientationRef.current == 'vertical')
            ? {start: rect.top - viewportBounds.top, end: rect.bottom - viewportBounds.top, viewportSpan: viewportBounds.height}
            : {start: rect.left - viewportBounds.left, end: rect.right - viewportBounds.left, viewportSpan: viewportBounds.width}

    }

    // Both counts are read as the shift runs, from the bands and the viewport as they stand then: a task
    // queued ahead of the shift may have moved bands, and the viewport may have gone on scrolling, since the
    // trigger crossing was observed. A count taken at the crossing and carried into the task ran against bands
    // that had since moved. Each returns 0 when the trigger is no longer where the crossing put it.

    // The backward trigger sits at the top of the lead head band, so the gap is what the bands beyond that band
    // must cover: the lead band always moves, and each band after it moves until the band that would lead has
    // its top above the viewport
    const measureBackwardShiftCount = (trigger) => {

        const headBandList = headBandListRef.current

        if (!headBandList.length || !trigger || !viewportRef.current) return 0

        const
            vertical = orientationRef.current == 'vertical',
            rect = trigger.getBoundingClientRect(),
            viewportBounds = viewportRef.current.getBoundingClientRect(),
            axisGap = vertical
                ? rect.bottom - viewportBounds.top
                : rect.right - viewportBounds.left

        if (axisGap < 0) return 0 // the trigger is before the viewport again

        let bandIndex = headBandList.length - 1
        let bandSpan = 0
        while (bandIndex > 0) {
            bandSpan += vertical ? headBandList[bandIndex - 1].offsetHeight : headBandList[bandIndex - 1].offsetWidth
            if (bandSpan >= axisGap) break
            bandIndex--
        }

        return headBandList.length - bandIndex

    }

    // shiftAxis('forward') takes bands off the front of the tail list, so the span is measured from the front
    const measureForwardShiftCount = (trigger) => {

        const tailBandList = tailBandListRef.current

        if (!tailBandList.length || !trigger || !viewportRef.current) return 0

        const
            vertical = orientationRef.current == 'vertical',
            rect = trigger.getBoundingClientRect(),
            viewportBounds = viewportRef.current.getBoundingClientRect(),
            axisGap = vertical
                ? viewportBounds.top - rect.bottom
                : viewportBounds.left - rect.right

        if (axisGap <= 0) return 0 // the trigger is no longer before the viewport

        const size = band => vertical ? band.offsetHeight : band.offsetWidth

        let bandIndex = 0
        let bandSpan = size(tailBandList[bandIndex])
        let nextSize = 0
        while ((bandSpan + nextSize) < axisGap) {
            bandSpan += nextSize
            bandIndex++
            if (bandIndex >= tailBandList.length) break
            nextSize = size(tailBandList[bandIndex])
        }

        return Math.min(tailBandList.length, bandIndex + 1)

    }

    // At every task boundary the cradle agrees with the viewport: no run stands wholly behind it, and the room
    // ahead is stood. A queued task that moves the cradle ends in followViewport, inside its own turn of the queue.
    // A second task would wait behind an answer already queued, and that answer filled its rows where the first
    // task had left the cradle, behind the viewport.
    // A task that only fills starts from the same measure. A scroll moves the viewport at once and the scroller's
    // response to it is a task queued later, so a fill that runs in between would stand its rows where the last
    // task left the cradle. The answer's task reaches the measure through bringOutrunCradleRef, and fills from it
    // before it applies the answer; the head overflow's entry takes it in place of its own adjustment; the host's
    // fill takes it before it clears the end memories, which the measure reads an end through.
    // The outrun is read from layout as the task runs, and before the task's own shift: that shift takes bands out
    // of the block the scroll is leaving, and a block it left short would read as an end the host had answered
    // empty at (evaluate's gate, below, which is this one). An outrun cradle is brought whole: every band goes to
    // the side the scroll came from, the axis is written under the viewport's own position, and the fill that
    // follows takes down what the scroll carried behind and stands the rows ahead. A fill alone stood them from
    // the old axis. The observers are off for the bring whoever makes it: a trigger the bring carries from one
    // side of the viewport to the other reports nothing, and its old position would be read as the cradle's.
    // True when the cradle was brought. A viewport with no box (a hidden scroller measures nothing) is at no
    // position, and is past nothing
    const bringOutrunCradle = () => {

        const
            viewport = viewportRef.current,
            vertical = orientationRef.current == 'vertical',
            tail = viewport && spanFromViewportStart(tailblockRef.current),
            outrunEnd = !tail?.viewportSpan ? null
                : (tail.end <= 0) ? 'tail'
                : (spanFromViewportStart(headblockRef.current).start >= tail.viewportSpan) ? 'head'
                : null

        if (outrunEnd && !endStands(outrunEnd) && (!isCradleShortAt(outrunEnd) || isFetchOpen(readEnd(), outrunEnd))) {

            assertIntersectionsDisconnect()

            if (outrunEnd == 'tail') {

                shiftAxis('forward', tailBandListRef.current.length)
                if (vertical) setAxisPosition(0, viewport.scrollTop + 1, 'outrun')
                else setAxisPosition(viewport.scrollLeft + 1, 0, 'outrun')

            } else {

                shiftAxis('backward', headBandListRef.current.length)
                if (vertical) setAxisPosition(0, viewport.scrollTop + viewport.clientHeight - 1, 'outrun')
                else setAxisPosition(viewport.scrollLeft + viewport.clientWidth - 1, 0, 'outrun')

            }

            return true

        }

        return false

    }

    bringOutrunCradleRef.current = bringOutrunCradle

    // the bring where the cradle is outrun, otherwise the caller's shift as it measures it; then the fill
    const followViewport = async (shift = null) => {

        if (!bringOutrunCradle() && shift) shift()

        await fillCradle()

    }

    // -------------------------[ intersection observations controller ]-------------------------

    const evaluate = useCallback( async (source) => {

        if (!viewportRef.current) return

        if (intersectionsMapRef.current.size < 7) return // incomplete initialization

        if (!portalIDListRef.current.length) return

        const 
            intersectionsMap = intersectionsMapRef.current,

            leadHeadblockBand = intersectionsMap.get('lead-headblock-band'),
            headblockOverflowTrigger = intersectionsMap.get('headblock-overflow-trigger'),
            leadHeadblockBandBackwardTrigger = intersectionsMap.get('lead-headblock-band-backward-trigger'),

            leadTailblockBand = intersectionsMap.get('lead-tailblock-band'),
            leadTailblockBandEndTrigger = intersectionsMap.get('lead-tailblock-band-end-trigger'),
            leadTailblockBandForwardTrigger = intersectionsMap.get('lead-tailblock-band-forward-trigger'),
            tailblockOverflowTrigger = intersectionsMap.get('tailblock-overflow-trigger')

        // --- complete overshoot - defensive

        const 
            allAreBefore =
                (
                    (headblockOverflowTrigger.rs3position == 'before') &&
                    (leadHeadblockBand.rs3position == 'before') && 
                    (leadHeadblockBandBackwardTrigger.rs3position == 'before') &&

                    (leadTailblockBand.rs3position == 'before') &&
                    (leadTailblockBandForwardTrigger.rs3position == 'before') &&
                    (leadTailblockBandEndTrigger.rs3position == 'before') &&
                    (tailblockOverflowTrigger.rs3position == 'before')
                ),
            allAreAfter = 
                (
                    (headblockOverflowTrigger.rs3position == 'after') &&
                    (leadHeadblockBand.rs3position == 'after') && 
                    (leadHeadblockBandBackwardTrigger.rs3position == 'after') &&

                    (leadTailblockBand.rs3position == 'after') &&
                    (leadTailblockBandForwardTrigger.rs3position == 'after') &&
                    (leadTailblockBandEndTrigger.rs3position == 'after') &&
                    (tailblockOverflowTrigger.rs3position == 'after')
                )

        // A viewport past every edge of a cradle that is short of its potential at that end has run past the end
        // of the data, not lost the cradle: the host was asked for more there and had none. That is the overflow
        // of that block, below, which asks once more and then holds the end. A full cradle the scroll has outrun is
        // brought to the viewport: every band goes to the side the scroll came from, the axis is set under the
        // viewport's own position, and the fill stands the rows ahead on the other side. The viewport is never
        // moved and never held for it: a scroll write against a fling puts the rows the user flung past back under
        // them and ends their momentum, and in Chrome the fling's remaining wheels are then applied to the
        // position written, which lands the viewport where it started
        const outrunEnd = allAreBefore ? 'tail' : allAreAfter ? 'head' : null

        // a cradle short at that end with a fetch open there is waiting on the host, not at the end of the data:
        // the scroll outran it again while the last fill was open, and the task queues behind that fill
        // Past an end the host has answered empty at there is no cradle to bring: the content ends where it ends, and
        // the end state brings the viewport back to its mark (bringBackToEndMark). The re-ask's open fetch is the
        // state's own, not a bet that rows are coming, so the end stands through it, as it does through the host's
        // own call of the fill
        if (outrunEnd && !endStands(outrunEnd) && (!isCradleShortAt(outrunEnd) || isFetchOpen(readEnd(), outrunEnd))) {

            assertIntersectionsDisconnect()

            const bringCradleToViewport = async () => {

                assertIntersectionsDisconnect()

                try {

                    const
                        // measured again as the task runs: a fill queued ahead of it may have stood rows under
                        // the viewport, and a cradle the viewport is back inside is left to the observers
                        block = spanFromViewportStart(outrunEnd == 'tail' ? tailblockRef.current : headblockRef.current),
                        stillOutrun = outrunEnd == 'tail'
                            ? block.end <= 0
                            : block.start >= block.viewportSpan

                    if (!stillOutrun) return

                    await followViewport()

                } finally {

                    requestIntersectionsConnect()

                }

            }

            await DOMManipulationQueue.enqueue(bringCradleToViewport)

            return
        }

        // --- oversize band vs viewport

        if (leadHeadblockBand.rs3position == 'in' || leadTailblockBand.rs3position == 'in') {

            const 
                allTriggersAreOutside = (
                    (headblockOverflowTrigger.rs3position != 'in') &&
                    (leadHeadblockBandBackwardTrigger.rs3position != 'in') &&
                    (tailblockOverflowTrigger.rs3position != 'in') &&
                    (leadTailblockBandForwardTrigger.rs3position != 'in') &&
                    (leadTailblockBandEndTrigger.rs3position != 'in')
                )
            if ( allTriggersAreOutside  && (
                ((leadHeadblockBand.rs3position == 'in') && (leadTailblockBand.rs3position != 'in'))
                || ((leadHeadblockBand.rs3position != 'in') && (leadTailblockBand.rs3position == 'in'))
            )) { // one of the leadbands is oversized

                // console.log('OVERSIZE BAND')

                return // ... so do nothing

            }
        }

        // --- head overflow

        // inside the end state at an end, and through its re-ask, that end's overflow trigger is not consulted: the
        // list is stabilized at the axis, and the end is asked again by a gesture past its mark (onEndScroll), not by
        // the crossing. The re-ask goes to adjustForEndOverflow itself (reaskEnd)
        if (( headblockOverflowTrigger.rs3position != 'before' ) && !endStands('head')) {

            // console.log('HEAD OVERFLOW')

            assertIntersectionsDisconnect()

            const backwardTrigger = leadHeadblockBandBackwardTrigger?.target

            const executeHeadOverflow = async () => {
    
                assertIntersectionsDisconnect()

                try {

                    // measured again as the task runs, as the outrun's cradle is: an answer applied after the crossing
                    // was observed may have stood rows in the head and put its edge back before the viewport. The
                    // overflow is then over, and the bands standing past the viewport's start are the backward
                    // shift's, counted as that shift counts them: none while its trigger is before the viewport too
                    if (spanFromViewportStart(headblockOverflowTriggerRef.current).end >= 0) {

                        // a cradle the scroll has carried the viewport wholly back past is brought to it instead: the
                        // adjustment would stand the head's room at the cradle's far edge, out of sight
                        if (!bringOutrunCradle()) adjustForHeadOverflow()

                        // a list arrived at on its first row is not moved: the entry snaps only a viewport that is
                        // past the mark
                        await adjustForEndOverflow('head', true)

                    } else {

                        await followViewport(() => {

                            const count = measureBackwardShiftCount(backwardTrigger)

                            if (count) shiftAxis('backward', count)

                        })

                    }

                } finally {

                    requestIntersectionsConnect()

                }
            }

            await DOMManipulationQueue.enqueue(executeHeadOverflow)

            return

        }

        // --- tail overflow

        if (( tailblockOverflowTrigger.rs3position != 'after' ) && headBandListRef.current.length && !endStands('tail')) {

            // console.log('TAIL OVERFLOW')

            assertIntersectionsDisconnect()

            const forwardTrigger = leadTailblockBandForwardTrigger?.target

            const executeTailOverflow = async () => {

                assertIntersectionsDisconnect()

                try {

                    // the crossing's entry puts the viewport's edge at the mark wherever it is
                    const settled = await adjustForEndOverflow('tail', false)

                    // this branch precedes the shift branch and returns, so while the tail's fetch stayed open a shift
                    // the scroll owed was deferred past the answer, and landed under whatever input followed it.
                    // The adjustment filled before that shift, at the axis as it stood: the room the shift opens,
                    // or the cradle the scroll has outrun by now, is the shared end's
                    if (!settled) await followViewport(() => {

                        const count = measureForwardShiftCount(forwardTrigger)

                        if (count) shiftAxis('forward', count)

                    })

                } finally {

                    requestIntersectionsConnect()

                }

            }

            await DOMManipulationQueue.enqueue(executeTailOverflow)

            return

        }

        // shift axis backward

        // 'after' is the trigger past the viewport's end with the viewport inside the head block: a crossing that
        // ran while the observers were disconnected (a resize debounce, a queued task) reconnects in that state,
        // with no trigger 'in', and the forward side already fires on its own past state ('before')
        if (( leadHeadblockBandBackwardTrigger.rs3position == 'in' || leadHeadblockBandBackwardTrigger.rs3position == 'after' ) && !endStands('head')) {

            assertIntersectionsDisconnect()

            const trigger = leadHeadblockBandBackwardTrigger.target

            const executeShiftBackward = async () => {

                assertIntersectionsDisconnect()

                try {

                    await followViewport(() => {

                        const count = measureBackwardShiftCount(trigger)

                        // with no head band left, shiftAxis('backward', 0) sets the axis just above the viewport for
                        // the backward fetch, as it always has; a count of 0 with head bands means the trigger is no
                        // longer past the edge, and nothing moves
                        if (count || !headBandListRef.current.length) shiftAxis('backward',count) // axis backward, bands forward

                    })

                } finally {

                    requestIntersectionsConnect()

                }

            } 

            await DOMManipulationQueue.enqueue(executeShiftBackward)

            return
        }

        // --- shift axis forward

        // where the end state stands at an end nothing is coming from it, so the cradle does not follow the viewport
        // there. The shift toward the other end stays live
        if ( leadTailblockBandForwardTrigger.rs3position == 'before' && !endStands('tail') ) {

            if (!tailBandListRef.current.length) return

            assertIntersectionsDisconnect()

            const trigger = leadTailblockBandForwardTrigger.target

            const executeShiftForward = async () => {

                assertIntersectionsDisconnect()

                try {

                    await followViewport(() => {

                        const count = measureForwardShiftCount(trigger)

                        if (count) shiftAxis('forward', count) // axis forward, bands backward

                    })

                } finally {

                    requestIntersectionsConnect()

                }

            }

            await DOMManipulationQueue.enqueue(executeShiftForward)

            return

        }

    },[])

    // The callers do not wait for an evaluation, so a failure inside one is reported, and the observers
    // are reconnected, here. The rest's reading is made once the evaluation has asked the queue for what the report
    // calls for, which it does before it first waits: the queue then tells whether the layout is to change
    const evaluateIntersections = useCallback((source) => {

        const evaluation = evaluate(source)

        readEndsAsReported()

        return evaluation.catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'evaluateIntersections', errorMessage(error), [source])

            requestIntersectionsConnect()

        })

    },[])

    // -------------------------[ scrolling hold ]-------------------------

    // The viewport is pinned where it is and cannot be scrolled until the hold ends.
    // overflow hidden along the list's axis is what stops the browser's own momentum. A browser
    // scrolls on its compositor first, so a list held by scrollTo alone is painted displaced, then
    // put back, on every momentum event (Safari shakes and can lose its place).
    // The hold closes the list's axis only, and the viewport stays the scroll container the gesture
    // began in: the cross axis is left open over the keeper, an inert element that gives it 1px of
    // range. With both axes hidden nothing is left for the viewport to scroll; Safari then drops the
    // gesture's hold on it and gives the rest of a fling's momentum to the nearest scrollable box
    // around the list. The range is what keeps it: an open cross axis with nothing to scroll is
    // dropped the same way. The pin (onViewportScroll) keeps the cross axis where it was, so the
    // keeper's pixel is never shown. A list with room across of its own (bands wider than the
    // viewport) is not kept there: its cross axis has a range without the keeper, and stays the
    // gesture's while the hold stands. The pin then puts back the list's axis alone.
    // A hold is how a scroll arrives at an end of the data (the end state, below), the same at the
    // head and the tail, and it lasts as long as the input it absorbs. The declared end state takes
    // it and ends it (endMachine: held), and what it does to the viewport follows that record
    // (followHold): the closed axis, the pin and the keeper are put on in the step that takes the
    // hold (holdScrolling) and taken off in the step that ends it (releaseHold), whatever ended it,
    // and nothing else puts them on or takes them off. Its clock is read
    // STANDARD_SCROLL_MOMENTUM_FADE after it began (releaseHoldAtRest): while input has been heard
    // within the quiet window the hold stands, and the reading is made again as that window runs
    // out. A momentum that outlives the first reading is so held once, and none of it is left to be
    // drawn past the end or to arrive there a second time. The hold is ended at once by a finger put
    // down on the list (onEndTouchStart), by a wheel away from that end (onEndWheel), by a new pull
    // toward it (takeEndInput), and where rows arrive there (the record's tie), and at a reading
    // where the rows at that end have grown out from under the viewport it keeps
    // (isHoldShortOfItsRows). The clock has one timer: it is set where the hold is put on and where
    // its own reading leaves the hold standing, and cleared where the hold is taken off
    const armHoldRelease = (wait) => {

        restoreScrollingTimeoutIDRef.current = setTimeout(releaseHoldAtRest,wait)

    }

    // An end's seat is the axis on the whole pixel that puts the content's edge on the end's mark under the viewport,
    // or less than a pixel inside it, as a return leaves it (slideToEndMark). It has one writer for a viewport that
    // is not brought there by a return. A viewport at the end (not short of its rest there: isShortOfRest), at
    // either end and whether or not the end is fixed, is given the seat by the axis and is not scrolled; one that
    // is further short is left where it is. An axis that is on its seat already is not written
    const seatAtEnd = (end, mark) => {

        const { isH, axis, viewportEdge, axisAt } = endGeometry(end)

        if (isShortOfRest(viewportEdge - mark)) return

        const
            rest = axisAt(mark),
            seat = (end == 'tail') ? Math.ceil(rest) : Math.floor(rest)

        if (seat == axis) return

        setAxisPosition(isH ? seat : 0, isH ? 0 : seat)

    }

    // Where a hold keeps the viewport: on the end's seat (seatAtEnd), so a pull that begins under the hold is
    // measured from the mark (takeEndInput). The mark is the one the record holds for the end, which the reading
    // that took the hold, or the one made under it (readHeldEnd), has just measured. The record of the scroll
    // position is then read from the viewport, since that record is what the pin puts back (onViewportScroll)
    // and the last scroll event may have written it before the viewport came to stand here
    const seatHold = (end) => {

        seatAtEnd(end, declaredMark(end))

        scrollTopRef.current = viewportRef.current.scrollTop
        scrollLeftRef.current = viewportRef.current.scrollLeft

    }

    const holdScrolling = (end) => {

        const
            hold = holdRef.current,
            viewport = viewportRef.current,
            vertical = (orientationRef.current == 'vertical'),
            keeper = document.createElement('div')

        seatHold(end)

        // 1px past the viewport on each side across the axis, so the range is there in a right-to-left box too
        keeper.dataset.type = 'hold-keeper'
        keeper.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;' + (vertical
            ?'top:0;left:-1px;width:calc(100% + 2px);height:1px'
            :'left:0;top:-1px;height:calc(100% + 2px);width:1px')

        // read as the hold opens, before the keeper is in: with it every viewport has a range across
        holdCrossOpenRef.current = vertical
            ?(viewport.scrollWidth > viewport.clientWidth)
            :(viewport.scrollHeight > viewport.clientHeight)
        viewport.append(keeper)
        hold.keeper = keeper
        viewport.style.overflowX = vertical?'auto':'hidden'
        viewport.style.overflowY = vertical?'hidden':'auto'
        immediateStopScrollingRef.current = true
        hold.end = end

        armHoldRelease(standardMomentumFadeRef.current)

    }

    const releaseHold = () => {

        const hold = holdRef.current

        clearTimeout(restoreScrollingTimeoutIDRef.current)
        immediateStopScrollingRef.current = false
        viewportRef.current && (viewportRef.current.style.overflow = 'auto')
        hold.keeper?.remove()
        hold.keeper = null
        hold.end = null

    }

    // The hold's follower (endMachine: createEndMachine). The record calls it in each step that changes whether
    // scrolling is held, or at which end, after the record is assigned. What stands on the viewport for an end the
    // record no longer holds is taken off, and what the record now holds is put on: the record is read as it is
    // now, so a call made twice for one step does nothing the second time. This is the one caller of both. Where a
    // hold has ended and none is put on, the list is at rest where the hold kept it, whatever ended the hold, and
    // where each end rests is read (readEndRests): a finger or a wheel can end a hold long before the scrolling
    // mode ends, and the scroll that comes next is judged by where it began
    const followHold = () => {

        const
            end = endHeld(readEnd()),
            hold = holdRef.current

        if (hold.end === end) return

        if (hold.end) releaseHold()
        if (end) holdScrolling(end)
        else readEndRests()

    }

    // fewer cells at an end of the cradle than it can hold there, counted as the fill counts them
    const isCradleShortAt = (end) => {

        const
            cradleActual = cradleActualRef.current,
            cradlePotential = cradlePotentialRef.current

        if (end == 'head') return !!cradlePotential.backwardCells && !cradleActual.backwardCells

        const
            tailBandList = tailBandListRef.current,
            firstBandShortfall = (tailBandList.length > 1)?cradleActual.cellsPerBand - tailBandList[0].childElementCount:0

        return cradleActual.forwardCells < (cradlePotential.forwardCells - firstBandShortfall)

    }

    // A hold runs out where the input it absorbs has: input heard within the quiet window keeps it, and the reading
    // is made again as that window runs out, so a hold with no input after it ends at this reading and none is kept
    // past the quiet that follows its last input. The pin (onViewportScroll) cannot keep a hold by itself: a scroll
    // event counts as input only where it finds the viewport moved from where the pin keeps it, so the pin's own
    // put-back is not input. The timer schedules the reading and decides nothing: the record is told what the
    // reading found (holdRead), and ends the hold or keeps it. A hold that runs out leaves the viewport where it
    // kept it, at rest. A held viewport is read by nothing else, so a reading owed at the other end through the
    // hold (endMachine: owed) is taken as it ends.
    // Input keeps a hold at its end only. A hold is taken with the viewport at the end's rows and keeps it where it
    // was taken, and nothing reports a row growing: rows that grow at that end under the hold leave the viewport
    // short of them with the scroll closed, and the input the hold absorbs is then a scroll toward rows the list
    // has yet to show. That hold ends at this reading whatever input is arriving, and the scroll that follows
    // comes to the end from inside the list (readEndRests). Short is read as a rest is (isShortOfRest): rows
    // that lay out a part of a pixel past the viewport's edge end nothing
    const isHoldShortOfItsRows = () => {

        const end = endHeld(readEnd())

        if (!end || !viewportRef.current) return false

        return isShortOfRest(endGeometry(end).viewportEdge - rowsEdgeAt(end))

    }

    const releaseHoldAtRest = () => {

        const wait = quietWindowLeft()

        tellEnd({type: 'holdRead', read: 'clock', short: isHoldShortOfItsRows(), quiet: wait <= 0})

        if (isScrollingHeld()) {
            armHoldRelease(wait)
            return
        }

        rereadEndsIfOwed()
        readEndsAtRest()

    }

    // The content has been put on a hold's seat from where it was drawn (from, along the axis, as far as the seat
    // moved it): a slide brings it in from there, as a return brings it, under the hold. The record names no return,
    // since the hold is its activity, and the input the hold absorbs leaves the slide to run (yieldBringBack). A slide
    // already running is taken up from where it draws the content
    const slideToHoldSeat = (end, from) => {

        const
            state = endStateRef.current,
            { isH } = endGeometry(end)

        const left = state.sliding ? readAxisSlide() : {x:0, y:0}

        state.sliding?.slide.cancel()

        const slide = slideAxis(isH ? left.x + from : 0, isH ? 0 : left.y + from, END_RETURN)

        state.sliding = {end, slide}

        slide.finished.then(() => {

            if (state.sliding?.slide === slide) state.sliding = null

        }, () => {})

    }

    // The reading of the end scrolling is held at, made where the record holds one as owed there: a fill has
    // carried that end's rows, or the hold took the place of a reading (endMachine: owed). It is made as the queue
    // drains (readEndsAtDrain), and does not wait for the hold's clock. The mark is measured from nothing, so that
    // it stands on the rows' edge as the fill left it. Rows that have grown out from under the viewport end the
    // hold in that step (isHoldShortOfItsRows), and the viewport is read as it is where any hold runs out. Rows
    // the fill carried took the viewport with them (carryEndMarks): this reading finds the content on its mark.
    // Rows that became smaller where they stand had left the mark further out than they end, and the mark
    // measured here leaves the viewport past it with the scroll closed. That hold stands: it is seated on the
    // mark again (seatHold), and the content is brought to it by a slide (slideToHoldSeat). The host is asked
    // nothing, no stretch is drawn, no end indicator is shown, and the hold ends as any other does. A reading that
    // finds the axis where it was moves nothing and leaves a running slide alone: this is read at each drain while
    // an ask stays owed there
    const readHeldEnd = (end) => {

        measureEndMark(end, true)

        tellEnd({type: 'holdRead', read: 'owed', short: isHoldShortOfItsRows()})

        if (!isScrollingHeld()) {
            rereadEndsIfOwed()
            readEndsAtRest()
            return
        }

        const { axis } = endGeometry(end)

        seatHold(end)

        const moved = axis - endGeometry(end).axis

        if (!moved) return

        slideToHoldSeat(end, moved)

    }

    // a hold live at the unmount is ended by the record's own step (unmounted), which takes what the hold put on
    // off the element it was put on; the timer of its clock is cleared there too, and by the scroller's cleanup
    useEffect(() => () => {
        tellEnd({type: 'unmounted'})
        clearTimeout(endStateRef.current.head.gestureTimeoutID)
        clearTimeout(endStateRef.current.tail.gestureTimeoutID)
    }, [])

    // -------------------------[ intersection observations support ]-------------------------

    const adjustForHeadOverflow = () => {

        const
            cradleActual = cradleActualRef.current

        if (!cradleActual.backwardBands) { // reposition

            if (orientationRef.current == 'vertical') {

                viewportRef.current.scrollTo(scrollLeftRef.current,AXIS_START_POSITION)
                scrollTopRef.current = viewportRef.current.scrollTop
                setAxisPosition(0,AXIS_START_POSITION - 1, 'head overflow')

            } else { // 'horizontal'

                viewportRef.current.scrollTo(AXIS_START_POSITION, scrollTopRef.current)
                scrollLeftRef.current = viewportRef.current.scrollLeft
                setAxisPosition(AXIS_START_POSITION - 1,0, 'head overflow')

            }

        } else { // reposition axis to top

            // console.log('SHIFT AXIS BACKWARD (from head overflow)')

            shiftAxis('backward',cradleActual.backwardBands)

        }

        cradleActual.totalCells = cradleActual.forwardCells + cradleActual.backwardCells
        cradleActual.totalBands = cradleActual.forwardBands + cradleActual.backwardBands

    }

    // -------------------------[ the end state, at the head and at the tail ]-------------------------

    // Once the host has answered empty at an end (the fill's one end memory: markQuiet / isQuietAt in useCells) and
    // the viewport has reached the content's edge there, the list is stabilized at the axis: that end's overflow
    // trigger is not consulted, and the scroller moves the viewport only to bring a gesture past the mark back. One
    // state with two ends: the head is the tail's mirror, and nothing below knows one from the other but by the
    // direction it reads in (endGeometry). Two marks meet at an end. The quiet mark is the end memory, the host's
    // answer. The position mark is where the viewport's edge rests, a distance from the axis outward: a shift, a
    // reset and a relayout all move the axis with the content, so the mark stays where the content is through them.
    // The declared end state (endMachine) holds it, at an end that stands or is asked and nowhere else, and nothing
    // here keeps a copy: a trim of the end row, a structural call, a reset, a new cradle or rows at the end leave the
    // state, and the mark goes with it. One viewport has one bring-back at a time, whichever end it is for: sliding is
    // the slide of the transform that returns an end's stretch ({end, slide}; slideToEndMark), or that brings the
    // content to a hold's seat (slideToHoldSeat). The touch that holds the list, under which none is
    // made, is the fingers that began on the viewport and are still on the screen (touches, by identifier); touchAt
    // is where the one finger of a touch last was ({id, x, y}), which each of its moves is measured from, and
    // inputAt is the time of the last input that is not a scroll event or a finger's move (quietWindowLeft).
    // lifted is whether the last input was the last finger leaving the list, and the scrolling it left has not
    // ended: a scroll heard then is a momentum's, wherever the finger began it (readArrival). A finger may lift
    // before the first scroll event of its own move is heard, so the lift says it whether scrolling is in flight
    // or not, and no clock ends it: the next finger, a wheel along the axis and the scrolling mode's end do.
    // wheelOffered is whether the last wheel along the axis could be cancelled, and null where it was heard
    // passively or inside the quiet window after the viewport came to hear it so, which says nothing of it
    // (onEndWheel).
    // No placeholder stands at an end for the state's own ask: what the user is shown there is the
    // end indicator, which stands in the content on the end's mark (shown is what it reads at that end: null, 'end',
    // 'failed' or 'searching', and shownAt is the mark it stands on; readEndIndicators)
    const endStateRef = useRef({
        head:{gestureTimeoutID:null, shown:null, shownAt:null},
        tail:{gestureTimeoutID:null, shown:null, shownAt:null},
        sliding:null,
        touches:new Set(),
        touchAt:null,
        lifted:false,
        restOwed:false,
        wheelOffered:null,
        inputAt:-Infinity,
    })

    const directionAt = (end) => (end == 'tail') ? 'forward' : 'backward'

    const endSlack = (end) => ((end == 'tail') && (layoutRef.current == 'variable')) ? END_SLACK : 0

    // inside the end state: the end is standing, as the declared end state has it (endMachine)
    const insideEndState = (end) => isEndStanding(readEnd(), end)

    // the end takes the user's input (endMachine: takesInput), whether or not the host has fixed it: the take and the
    // stretch it draws read this, and never the host's option
    const takesInputAt = (end) => endTakesInput(readEnd(), end)

    // the declared end state has the end: it is standing there, or being asked again, by a gesture's end or by the
    // host's own call of the fill. Nothing is begun at an end the record has left (no clock armed, no return
    // started): what was begun would be ended with nothing to end it by
    const endOwnsActivity = (end) => isEndStanding(readEnd(), end) || isEndAsking(readEnd(), end)

    // the mark the declared end state holds at the end: none at an end that state has left
    const declaredMark = (end) => endMarkAt(readEnd(), end)

    // whose ask the declared end state holds the end by: a gesture's end, the host's own call of the fill, or no ask
    const declaredAsker = (end) => endAskedBy(readEnd(), end)

    // the end stands, inside the state and through an ask, as the declared end state has it
    const endStands = (end) => endOwnsActivity(end)

    // a slide of the axis is bringing the end's content back to its mark, as the declared end state has it
    const endSlidesBack = (end) => isEndSliding(readEnd(), end)

    // what is under way is this end's own: a gesture's clock or a stretch there, a return to its mark, or a hold
    const activityIsAt = (end) => isEndActive(readEnd(), end)

    // scrolling is held, at whichever end: one viewport has one hold
    const isScrollingHeld = () => isEndHeld(readEnd(), 'head') || isEndHeld(readEnd(), 'tail')

    // an empty headblock still measures a pixel: with no head row the head's dimension is nothing
    const headRowsDimension = () => {

        if (!cradleActualRef.current.backwardCells) return 0

        return (orientationRef.current == 'horizontal') ? headblockRef.current.offsetWidth : headblockRef.current.offsetHeight

    }

    // An end read from the axis outward, toward that end: the content's edge, the viewport's edge on that side, and
    // the scroll position that puts the viewport's edge at a distance (axisAt: the axis position that does, with the
    // viewport left where it is). The tail's distances run forward of the axis and the head's backward of it, which
    // is the whole of the difference between the ends
    const endGeometry = (end) => {

        const
            isH = orientationRef.current == 'horizontal',
            viewport = viewportRef.current,
            axis = isH ? axisPositionRef.current.x : axisPositionRef.current.y,
            headDim = headRowsDimension(),
            tailDim = isH ? tailblockRef.current.offsetWidth : tailblockRef.current.offsetHeight,
            viewportDim = isH ? viewport.clientWidth : viewport.clientHeight,
            scrollPos = isH ? viewport.scrollLeft : viewport.scrollTop

        return (end == 'tail')
            ? {
                isH, axis, viewportDim,
                contentEdge: tailDim,
                viewportEdge: scrollPos + viewportDim - axis,
                scrollPositionAt: (distance) => axis + distance - viewportDim,
                positionAt: (distance) => axis + distance,
                axisAt: (distance) => scrollPos + viewportDim - distance,
            }
            : {
                isH, axis, viewportDim,
                contentEdge: headDim,
                viewportEdge: axis - scrollPos,
                scrollPositionAt: (distance) => axis - distance,
                positionAt: (distance) => axis - distance,
                axisAt: (distance) => scrollPos + distance,
            }

    }

    // An end's rows' edge, from the axis outward. Placeholders standing past the rows there (an ask the end state did
    // not make: the fill that follows a structural call) are not counted, from their first whole band out: a band that
    // rows and placeholders share is the rows' band. A block that holds no cell has no edge to measure: what its
    // lead band stands on with nothing in it is not a row's
    const rowsEdgeAt = (end) => {

        const
            isH = orientationRef.current == 'horizontal',
            portalIDList = portalIDListRef.current,
            isTail = (end == 'tail'),
            block = isTail ? tailblockRef.current : headblockRef.current,
            bands = isTail ? [...tailBandListRef.current].reverse() : headBandListRef.current

        if (!isTail && !cradleActualRef.current.backwardCells) return 0
        if (isTail && !cradleActualRef.current.forwardCells) return 0

        let standing = 0

        if (isTail) for (let index = portalIDList.length - 1; index >= 0 && isPlaceholderID(portalIDList[index]); index--) standing++
        else for (let index = 0; index < portalIDList.length && isPlaceholderID(portalIDList[index]); index++) standing++

        let firstBand = null

        for (const band of bands) {

            const cells = band.childElementCount

            if (!cells || cells > standing) break

            standing -= cells
            firstBand = band

        }

        if (!firstBand) return isH ? block.offsetWidth : block.offsetHeight

        const blockRect = block.getBoundingClientRect(), bandRect = firstBand.getBoundingClientRect()

        if (isTail) return isH ? (bandRect.left - blockRect.left) : (bandRect.top - blockRect.top)

        return isH ? (blockRect.right - bandRect.right) : (blockRect.bottom - bandRect.bottom)

    }

    // The viewport's forward edge, from the axis, with its leading edge at the head's rest. A head that stands rests
    // on its first row's edge, its mark, with the axis on the whole pixel at the edge or before it: its seat
    // (enterEndState), which gives up the pixel the head's repositioning leaves before the first row. The forward
    // edge is read from that seat, so it holds the part of a pixel the seat is short of the rest, and a list that
    // fits its viewport with both ends fixed has one seat, the head's: the tail's arrival, its return and its
    // settle read it back from the tail's mark and compute none of their own. It is written as the viewport's edge
    // is read (endGeometry), so on that seat the tail's edge is on its mark exactly. One definition, for the tail's
    // floor (endMark) and its wait for the head (tailWaitsForHead)
    const forwardEdgeAtHeadRest = (viewportDim) => {

        const { axisAt } = endGeometry('head')

        return axisAt(viewportDim) - Math.floor(axisAt(rowsEdgeAt('head')))

    }

    // The mark is the rows' edge plus that end's slack, or the previous mark where that is further out:
    // growth moves it on, and a shrink leaves the room the viewport had shown. A viewport whose edge is short of the
    // rows' edge has scrolled back to see the content's end, and the mark is reset to it. One definition: nothing
    // that stands past the rows is in it, so the mark that is read is the mark that is kept. Read only where the end
    // stands, or on entry. The previous mark is the declared end state's (endMachine): there is none at an end that
    // state has left, and a fresh measure takes none.
    // A content shorter than the viewport is at its head and its tail at once, and it rests at its head. Where the
    // head stands (its own end state, through its re-ask, or the host's empty answer there), the tail's mark is never
    // short of the viewport's forward edge with its leading edge at the head's rest (forwardEdgeAtHeadRest): a mark
    // the viewport could reach only by going past the head's would have each end bring the viewport back from the
    // other's, in turns, for as long as the list stood. A cradle with rows above still to come is crossed, which is
    // how the head is asked for them
    const endMark = (end, fresh) => {

        const
            { viewportEdge } = endGeometry(end),
            floor = endFloor(end),
            previous = fresh ? null : declaredMark(end)

        return (viewportEdge < rowsEdgeAt(end)) ? floor : Math.max(previous ?? floor, floor)

    }

    // what an end's rows call for, with no room kept: the least its mark can be
    const endFloor = (end) => {

        const
            { viewportDim } = endGeometry(end),
            headStands = (end == 'tail') && (endStands('head') || isQuietAt('backward'))

        return Math.max(rowsEdgeAt(end) + endSlack(end), headStands ? forwardEdgeAtHeadRest(viewportDim) : 0)

    }

    // every reading of the mark is told to the declared end state (endMachine): nothing reports a row at the end
    // growing, so the mark it holds is the one last measured here
    const measureEndMark = (end, fresh = false) => {

        const mark = endMark(end, fresh)

        tellEnd({type: 'measured', end, mark})

        return mark

    }

    // a re-banding moves the rows' edges under every mark that is held, so each is measured again from nothing. The
    // declared end state holds a mark where the end stands or is asked: an end it has left has none to measure
    const remeasureHeldMark = (end) => {

        if (!endStands(end)) return

        measureEndMark(end, true)

    }

    // a shift moves the axis under the content by the moved band's dimension, and each mark stays with the content:
    // the tail's is that much nearer the axis, the head's that much further. The declared end state is told the
    // shift and moves the marks it holds. An indicator that is shown stands on its mark from the axis, so it is told
    // the mark again
    const keepEndMarksUnderShift = (delta) => {

        const { head, tail } = endStateRef.current

        tellEnd({type: 'shifted', delta})

        if ((head.shown !== null) || (tail.shown !== null)) readEndIndicators()

    }

    // Placeholder cells taken out from between an end's rows and the axis bring those rows nearer the axis by what
    // was taken, and a mark held at that end goes with them, as it goes with the axis under a shift. The rows' edge
    // is read here before the cells go, at each end the declared end state holds a mark at, and what is handed back
    // reads it again once they have gone and tells how far it moved. A viewport that stood at the end before they
    // went (not short of its rest there: isShortOfRest) is kept where it stood against the mark: the axis goes with
    // the rows by what they moved, so what the viewport shows of that end's rows stays where it was, a list at rest
    // there is on its mark still, and a stretch drawn there is drawn as it was. A viewport short of the end is not
    // read against the mark here: the fill is part way through its change to the list. An end scrolling is held at
    // is kept as any other is: the rows stay where they are under the hold, and the hold's own reading finds the
    // content on its mark and slides nothing (readHeldEnd). Where the mark moved the record holds that reading as
    // owed (endMachine: carried), and the queue's drain takes it (readEndsAtDrain), or a reading of the ends before
    // it
    const carryEndMarks = () => {

        const marked = ['head', 'tail']
            .map((end) => ({end, mark: declaredMark(end)}))
            .filter(({mark}) => mark !== null)
            .map(({end, mark}) => ({end, edge: rowsEdgeAt(end), atEnd: !isShortOfRest(endGeometry(end).viewportEdge - mark)}))

        return () => marked.forEach(({end, edge, atEnd}) => {

            const by = rowsEdgeAt(end) - edge

            tellEnd({type: 'carried', end, by})

            if (!by || !atEnd) return

            const { isH, axis } = endGeometry(end), kept = (end == 'tail') ? axis - by : axis + by

            setAxisPosition(isH ? kept : 0, isH ? 0 : kept)

        })

    }
    carryEndMarksRef.current = carryEndMarks

    // the entry's snap: the viewport's edge is put at the mark, instantly
    const snapToEndMark = (end, mark, onlyIfPast) => {

        const
            { isH, viewportEdge, scrollPositionAt } = endGeometry(end),
            position = scrollPositionAt(mark)

        if (onlyIfPast && (viewportEdge <= mark)) return

        // a browser may round the position it is given: the record is what the viewport reports once it is put there
        if (isH) {
            viewportRef.current.scrollTo(position, viewportRef.current.scrollTop)
            scrollLeftRef.current = viewportRef.current.scrollLeft
        } else {
            viewportRef.current.scrollTo(viewportRef.current.scrollLeft, position)
            scrollTopRef.current = viewportRef.current.scrollTop
        }

    }

    // Rows have taken an end's cell: the declared end state hands the end over in the step it is told so (followEnd),
    // from a fill that is part way through its change to the list or from the leaving below. The mark went with the
    // end in that step, and a return waiting on its timer was a return to that mark, so the timer goes here, and the
    // end stands on nothing until it is entered again. The viewport is not read here: the record leaves what the
    // leaving reads of it owed to the fill's end (leaveEndState)
    const dropEndMark = (end) => {

        const state = endStateRef.current[end]

        clearTimeout(state.gestureTimeoutID)
        state.gestureTimeoutID = null

    }

    // Rows have arrived at an end: it is not the end of the data, and a state standing there is left. Its mark no
    // longer applies, so a return waiting on its timer is dropped and one running is stopped where it is: the
    // viewport is never taken over new rows. Called when the fill is done, it takes what the fill's own tells left
    // owed as well, at whichever end
    const leaveEndState = (end) => {

        // told whether or not a mark stands: an end that is known and was never entered has no mark, and rows
        // placed there end its memory as they end a standing one's. The mark goes in the tell (dropEndMark)
        tellEnd({type: 'invalidated', end, cause: 'rows'})

        if (!isLeaveOwed(readEnd())) return

        tellEnd({type: 'left'})

        yieldBringBack()

        readEndIndicators()

    }

    // What the end indicator reads at each end, from the state as it stands: nothing unless the end stands and a gap
    // is open past its mark, which is the viewport's edge past the mark, or the content still sliding back to it (a
    // fixed end's return: the gap is drawn until the slide has finished). Then the end word inside the state
    // ('failed' where the host's last answer there was a failure, which the scroller has no words of its own for),
    // and the searching text while the state's own ask is out: the declared end state says whose ask an end's is, a
    // gesture's end or the host's own call of the fill. An end that stands through the host's shows nothing: that
    // fill's placeholders are what is shown. The indicator stands in the content on the end's mark, outward of it:
    // in the gap, never over a row, and out of sight at rest whatever it reads. The component is told what each end
    // reads and the mark it stands on, only when one of them has changed. Taken at every reading of the viewport and
    // every transition of the state
    const readEndIndicators = () => {

        if (!viewportRef.current) return

        let changed = false

        for (const end of ['head', 'tail']) {

            const
                state = endStateRef.current[end],
                direction = directionAt(end),
                past = endStands(end) && ((endGeometry(end).viewportEdge > measureEndMark(end)) || endSlidesBack(end)),
                shown = !past ? null
                    : insideEndState(end) ? ((quietReasonAt(direction) == 'failed') ? 'failed' : 'end')
                    : (declaredAsker(end) == 'gesture') ? 'searching' : null,
                shownAt = (shown === null) ? null : measureEndMark(end)

            if ((shown !== state.shown) || (shownAt !== state.shownAt)) {
                state.shown = shown
                state.shownAt = shownAt
                changed = true
            }

        }

        if (changed) setEndIndicators(
            {head:endStateRef.current.head.shown, tail:endStateRef.current.tail.shown},
            {head:endStateRef.current.head.shownAt, tail:endStateRef.current.tail.shownAt},
        )

    }

    // Entry, once. The end is marked where the answer did not mark it (the inline fill's empty answer at cap 0 marks
    // nothing at the tail, and the trigger's inference from a cradle still short after the fill is the end). The
    // viewport is snapped to the mark (only when it is past it, where the caller says so: a list opened or arrived at
    // on its first row is not moved) and, under input, held to stop its momentum: the entry tells the record a
    // reading in flight (readArrival), which takes the hold there as it does for a scroll event. No hold is
    // taken while a finger is down: the scroll is the finger's, not a momentum, and a hold would take the list out
    // of the hand for as long as it stood. An answer at an end the declared end state has already, standing or asked,
    // arrives on the mark that state holds and reads the viewport against it: one still past the mark is returned to
    // it.
    // An end that stands rests on its mark. The mount and the head's repositioning rest the viewport a pixel short
    // of the first row (isViewportAtEnd), which keeps the head's triggers before the viewport while the head may
    // still bring rows, and at either end a viewport may come to rest between pixels, or be put by its browser on a
    // coarser grid than the mark is read on. From the entry the triggers are not consulted, and what the viewport is
    // short of the mark by is given up here wherever it is at the end (not short of its rest there: isShortOfRest),
    // whether or not the end is fixed: the axis is put under the viewport (seatAtEnd), and the viewport is not
    // scrolled. The content moves by that, less than two pixels, once. A viewport that is further from the mark has
    // scrolled there, is left where it is, and arrives.
    // An entry where the viewport has come to rest (atRest, readEndsAsReported) takes no hold: nothing is arriving to
    // hold, though the scrolling that brought the viewport may still read as recent. The entry reads where the
    // scroll that next crosses the mark comes from, and tells the record (restRead; endMachine: fromShort). In the
    // scrolling mode a scroll is in flight and has come to the end, and the mode's end reads where it rests.
    // Outside the mode the viewport is at rest, whatever the time of the last scroll event says (the setup's own
    // scroll leaves one behind and no mode to end), and is read where it stands
    const enterEndState = (end, onlyIfPast, atRest = false) => {

        const direction = directionAt(end)

        // the end memory itself is read, not the declared end state: this decides the memory's write
        if (!quietMarkStandsAt(direction)) markQuiet(direction, 'end')

        if (endOwnsActivity(end)) {

            // the declared end state has the end already, standing or asked: the answer arrives on the mark it holds
            tellEnd({type: 'arrived', end, mark: declaredMark(end), enters: false})
            readViewportAtEnd(end, false)
            readEndIndicators()
            return

        }

        const mark = measureEndMark(end)

        tellEnd({type: 'arrived', end, mark, enters: true})

        snapToEndMark(end, mark, onlyIfPast)

        seatAtEnd(end, mark)

        tellEnd({type: 'restRead', end, short: (!atRest && immediateIsScrollingRef.current) || isShortOfRest(endGeometry(end).viewportEdge - mark), moving: false})

        if (!atRest && isScrollInputRecent()) readArrival(end, true)

        readEndIndicators()

    }

    // What is left of the quiet window. A gesture has ended when no input has arrived for SHORT_MOMENTUM_FADE: a
    // wheel or a momentum scroll has no event that ends it, so the time since the last input is the only sign. Input
    // is a scroll event of the list (the component keeps the time of each that reports a move), a wheel along its
    // axis, a touch's start, and the last of its fingers lifting (inputAt)
    const quietWindowLeft = () => {

        const lastInput = Math.max(lastScrollEventTimeRef.current, endStateRef.current.inputAt)

        return shortMomentumFadeRef.current - (performance.now() - lastInput)

    }

    // Every unpinned scroll event reads the viewport against the mark of each end it is inside the state at. A
    // gesture past the mark is brought back once the input has faded (SHORT_MOMENTUM_FADE from the last scroll
    // event), not fought while it runs; a gesture that comes back inside the mark by itself owes nothing. The ask is
    // the gesture's, and the scroll events' reading is the only one that carries it. A held viewport is read by
    // nothing: the mode's end re-reads the viewport for it (onEndScrollingModeEnd), so no reading is dropped.
    //
    // Every other reading is the same one without the ask: an answer that stands the state up again (enterEndState),
    // the mode's end, the end of a touch, a bring-back stopped for input, the timer of an earlier one. It is taken
    // wherever the end stands, so also while a re-ask is out, against the same mark. It waits only what is left of
    // the quiet window, and the timer it leaves decides nothing: it takes the reading again. With none left it
    // returns the viewport (returnToEndMark). A bring-back a gesture has already scheduled stands, with its ask: a
    // reading not asked is not taken beside a running clock. The clock's own turn is that reading (atClock): the
    // record still names the clock there, and what is read decides whether it runs on.
    //
    // No clock is started that the record does not name. A reading past the mark taken while a return stands (a
    // slide back still running at the other end, a re-ask waiting its turn in the queue) leaves the record's one
    // activity where it is, so a clock started here would be a second activity nothing ends: it would fire on its
    // own, beside whatever stood by then, and ask. The reading is owed instead: the record keeps it at this end, with
    // the ask it carried (endMachine: owed), and it is taken where that return ends (rereadEndsIfOwed): as a pull's
    // where it was owed with its ask and the end still stands, and otherwise by a reading that asks nothing (rereadEnds)
    const readViewportAtEnd = (end, ask, inTask = false, atClock = false) => {

        const state = endStateRef.current[end]

        if (isScrollingHeld() || !(ask ? insideEndState(end) : endStands(end))) return

        if (!ask && !atClock && isEndClockRunning(readEnd(), end)) return

        const
            mark = measureEndMark(end),
            { viewportEdge } = endGeometry(end)

        clearTimeout(state.gestureTimeoutID)
        state.gestureTimeoutID = null

        if (viewportEdge <= mark) tellEnd({type: 'scrolled', end, read: 'clock', mark, past: false, armed: false, ask: false})
        if (viewportEdge <= mark) return

        const wait = ask ? shortMomentumFadeRef.current : quietWindowLeft()

        tellEnd({type: 'scrolled', end, read: 'clock', mark, past: true, armed: wait > 0, ask})

        if ((wait > 0) && !isEndClockRunning(readEnd(), end)) return
        if (wait > 0) state.gestureTimeoutID = setTimeout(() => bringBackToEndMark(end, ask), wait)
        else if (inTask) glideToEndMark(end)
        else returnToEndMark(end)

    }

    // A list at rest at an end that stands, whose mark has been read again under it, is left on the end's seat
    // (seatAtEnd) where the viewport is on the mark or inside it. Past the mark the return brings it back
    // (readViewportAtEnd), and in the scrolling mode the list is not at rest: where that mode ends is where the user
    // left it. A mark kept further out than its rows call for (endFloor) is room the viewport had shown, after its
    // rows or the viewport shrank: the list is not taken back into it, so a settle leaves the viewport no further
    // past its rows than it found it, and a list that fits its viewport stays at its head. The host is asked
    // nothing, nothing is drawn, and the record names no activity
    const settleAtEnd = (end) => {

        const mark = declaredMark(end)

        if (immediateIsScrollingRef.current || (endGeometry(end).viewportEdge > mark) || (mark > endFloor(end))) return

        seatAtEnd(end, mark)

    }

    // The return of a viewport past a mark without an ask is a task of the queue, like every other act on the list:
    // a re-ask or an answer waiting its turn ahead of it goes first, and the reading is taken again as the task runs,
    // against the list as it stands then
    const returnToEndMark = (end) => {

        const returnTask = async () => {

            try {

                if (viewportRef.current) readViewportAtEnd(end, false, true)

                if (isIdle(readEnd())) rereadEndsIfOwed()

            } finally {

                requestIntersectionsConnect()

            }

        }

        DOMManipulationQueue.enqueue(returnTask).catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'returnToEndMark', errorMessage(error), [end])

        })

    }

    // The tail's mark has a floor that reads the head (endMark): a list that fits its viewport rests at its head. While
    // the head is being asked and the cradle's rows fit the viewport, the host's answer there says whether the tail's
    // mark is its rows' edge or that floor, so a reading of the tail taken for the list (not for a gesture) waits for
    // the answer, and is taken again after it (rereadTailAfterHead)
    const tailWaitsForHead = () => {

        const { viewportDim } = endGeometry('tail')

        return isFetchOpen(readEnd(), 'head') && !isQuietAt('backward') &&
            (forwardEdgeAtHeadRest(viewportDim) > (rowsEdgeAt('tail') + endSlack('tail')))

    }

    // The rest after a resize of the viewport, read as the resize's own task ends, once its layout and its fill are
    // done. A resize holds the cell at the axis where it is, so an end that stands can be left with the viewport past
    // its mark, and no scroll says so. After a re-band (the cells per band changed) the rows at each end are other
    // rows: each mark that is held is measured again from its rows' edge, never carried across (remeasureHeldMark); the
    // head first, as the tail's floor reads it. Each standing end is then read. A viewport past a mark comes back by
    // the return a gesture's end takes; one at the end is left on its seat (settleAtEnd), and one short of its rest
    // there stays where the resize left it. The elastic's numbers are read where the resize left the viewport,
    // before either, and where the viewport is at rest the record is told where (readEndRests): a viewport that
    // grew onto a mark it rested short of is at rest at its end, and the scroll that next crosses that mark begins
    // there. Under a scroll nothing is at rest and nothing is told: that scroll came from where the last reading
    // found it, and the mode's end reads the rest
    const readEndsAfterResize = (rebanded) => {

        if (!viewportRef.current) return

        for (const end of ['head', 'tail']) {

            if (rebanded) remeasureHeldMark(end)

            if (!endStands(end)) continue

            if (rebanded) tellEnd({type: 'resized', end, mark: declaredMark(end)})

            readEndElastic(end)

            if ((end == 'tail') && tailWaitsForHead()) continue

            readViewportAtEnd(end, false, true)
            settleAtEnd(end)

        }

        if (!immediateIsScrollingRef.current) readEndRests()

        readEndIndicators()

    }

    // An answer at the head may be the one a reading of the tail waited for, or the tail's entry (onRunEnded). The
    // tail is read again in a task of the queue, which runs after the answer's own: it reads the head as the answer
    // left it, and waits again where the head is asked again. An entry that waited is taken where the host's answer
    // there still stands and the viewport is at the tail. A hold at the head does not stand it off, as it stands off
    // an answer: the head's own entry may have taken that hold in the answer this task is behind, and nothing reads
    // the tail after it
    const rereadTailAfterHead = () => {

        if (!endStands('tail') && !isQuietAt('forward')) return

        const rereadTask = async () => {

            try {

                if (!viewportRef.current || tailWaitsForHead()) return

                if (endOwnsActivity('tail')) readViewportAtEnd('tail', false, true)
                else if (isQuietAt('forward') && isViewportAtEnd('tail')) enterEndState('tail', true)

            } finally {

                requestIntersectionsConnect()

            }

        }

        DOMManipulationQueue.enqueue(rereadTask).catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'rereadTailAfterHead', errorMessage(error), [])

        })

    }

    // The pull past a fixed end is a small elastic, carried by the axis: the gap between the mark and the viewport's
    // edge is cap·t / (t + cap) of the travel t (one for one at the mark, never the cap), and travel back toward the
    // mark is drawn one for one, so the content follows the hand home, and a pull that turns outward again is damped
    // from where the content stands. The curve and its inverse are read wherever a gap is drawn or found
    const endElasticCap = (viewportDim) => Math.min(END_ELASTIC_CAP, viewportDim / 10)

    const elasticTravelAt = (gap, cap) => (gap <= 0) ? gap : (gap < cap) ? cap * gap / (cap - gap) : Infinity

    const elasticGapAt = (travel, cap) => (travel <= 0) ? travel : (travel < Infinity) ? cap * travel / (travel + cap) : cap

    // A list that fits its viewport with both ends fixed rests on both marks at one position (forwardEdgeAtHeadRest):
    // the two rests are less than the pixel the seat is quantized to apart, read from the two marks as they are
    // kept, wherever the viewport is. There the ends are one place. On every list at most one end is out at a time:
    // the declared end state holds one activity, and what it named at an end (its gesture's clock, its stretch) is
    // ended as the other end's takes its place (stopEndedActivity). What a stretch leaves between pixels at an end
    // (its travel, and a drawn gap short of the mark) is no activity, and no activity's ending takes it: an end that
    // goes out tells the record to close that at the other end (closeOtherEnd). And while one end holds the scroll
    // the other reads nothing past its mark (otherEndHolds)
    const restsAreOne = () => {

        if (!isEndFixed('head') || !isEndFixed('tail') || !insideEndState('head') || !insideEndState('tail')) return false

        return (endMarkAt(readEnd(), 'head') + endMarkAt(readEnd(), 'tail') - endGeometry('tail').viewportDim) < 1

    }

    const otherEndHolds = (end) => isEndHeld(readEnd(), (end == 'tail') ? 'head' : 'tail')

    const closeOtherEnd = (end) => {

        tellEnd({type: 'scrolled', end: (end == 'tail') ? 'head' : 'tail', read: 'closed'})

    }

    // The viewport is short of its rest at an end where its edge is two pixels or more short of the end's mark: an
    // end rests on its mark, the axis is seated within a pixel of that, and a browser may report the scroll position
    // up to a pixel from where it keeps it. What is nearer than that is at the end. This is the one reading of it:
    // a pull is taken from there (takeEndInput, stretchEnd), a scroll that crosses the mark from there began at the
    // end (readEndRests, drawEndElastic), a list is seated from there (seatAtEnd), and a viewport there goes with
    // its rows where a mark is carried with them (carryEndMarks)
    const isShortOfRest = (past) => past <= -2

    // Where the scrolling has ended the viewport is at rest, and so it is where a return has put the list on a mark
    // (slideToEndMark) and where a hold has ended, whatever ended it (followHold), though the scrolling that came
    // there may not have ended: each end the state holds reads where, and tells the record (restRead). The scroll
    // that next crosses its mark begins at the end, or comes to it (endMachine: fromShort). A list that fits its
    // viewport is short of one end while it is pulled past the other, and the return there brings it to the rest
    // of both. A hold can end after the viewport is gone: nothing is read then
    const readEndRests = () => {

        if (!viewportRef.current) return

        for (const end of ['head', 'tail']) {

            const mark = declaredMark(end)

            if (mark !== null) tellEnd({type: 'restRead', end, short: isShortOfRest(endGeometry(end).viewportEdge - mark), moving: false})

        }

    }

    // A reading in flight has the viewport at an end that stands, on its mark or past it: the record is told, and
    // takes a hold there or does not (endMachine: the one place scrolling comes to be held). Two readings are made
    // so: a scroll event that carries the viewport past the mark (drawEndElastic), and the entry of an end under a
    // scroll (enterEndState). What the record cannot read is told with it: whether a finger is down, and whether
    // the scroll is what the last finger left as it lifted (lifted). What a hold does to the viewport follows the
    // record inside the tell (followHold), so the reading comes back as whether scrolling is held at this end
    const readArrival = (end, entered) => {

        tellEnd({type: 'scrolled', end, read: 'arrival', entered, finger: endStateRef.current.touches.size > 0, lifted: endStateRef.current.lifted})

        return isEndHeld(readEnd(), end)

    }

    // A pull the browser makes at a fixed end (one the scroller could not take) is drawn on the same curve: a scroll
    // that begins at rest on the mark, within the pixel the axis is seated on, and every scroll after it for as long
    // as the pull stands (travel). So is every scroll made past the mark with a finger down: it is the finger's
    // travel, and nothing arrives under a finger. Any other scroll that carries the viewport past the mark arrives
    // there, as a scroll arrives at an end whose answer comes back empty, where it has come to the end from short
    // of its rest (endMachine: fromShort): at any end that stands, fixed by the host or open, however long after
    // the last input its event is heard. The record judges it (readArrival) from what each reading of the rest
    // told it, and no clock is read. Where the two rests are one, a scroll that comes back across the rest from
    // two pixels or more out past the other end has come from short of this one, and arrives. Each scroll event
    // tells where the viewport stood before it (before, the record of the scroll position as the event found it),
    // against the mark as it stands now: a viewport that rows left short of its rest with no event, by growing
    // under it, is read short by the event that next moves it. One that began with the viewport at rest at the
    // end is a pull however slowly it begins, though its first event does no more than close what the rest was
    // inside the mark and leaves no travel behind it.
    // The scroll is held, which puts the axis where the content's edge is on the mark under the viewport, as the
    // return leaves it (seatHold), and the clock an earlier reading left at that end is ended: a momentum is the
    // compositor's, and a write of the axis in its scroll events is a frame behind it. Past the mark the scroll
    // position travels as the browser scrolls it, and the axis goes with it, short of the part of the travel that
    // is drawn. Here the axis moves by whole pixels, as a shift moves it, and never draws past the curve; the
    // travel is kept unrounded, so a slow pull adds up as a fast one does. A gap the elastic did not draw (a
    // viewport found out past the cap) is not pulled in: it stops growing. The write is made in the scroll event,
    // outside the queue, so that the content is drawn where the hand is in the event's own frame: every write of
    // the axis reads it in the same turn, so none is lost to this one. A viewport the browser has brought to the
    // mark or inside it, over an axis a pull left between pixels, has its axis put on a whole one
    // (settleAxisAtEnd). The pull's figures are the record's (endStretchAt): each reading made here is told, and
    // the next is measured from what the record holds.
    //
    // At an open end a pull the browser makes is drawn on the same curve, and it is asked again by the pull that
    // is drawn: a scroll held on arrival draws nothing and asks nothing, so a momentum from inside the list into an
    // open end that stands is absorbed there, and the end is asked by the pull begun at it. While the end is asked
    // again, by a gesture or by the host's fill, no scroll is taken there (takeEndInput), and one scroll is held:
    // the momentum the last finger left as it lifted, which is held at an end that stands as well, wherever it
    // began (endMachine: lifted), and is the one scroll read for its arrival at an end that is asked. Rows that
    // answer are laid at the mark, where that momentum would not find them. It is read at a fixed end the host's
    // fill is asking as well, where no other scroll is read and no stretch is drawn: what the finger scrolled past
    // that mark was not drawn in, so the hold seats the content from there at once.
    // Every other scroll that carries the viewport past an asked end's mark is travel. Where the hold is taken over
    // a gap a pull had drawn, the content is on its seat in that step and is drawn from the gap, and slides in as
    // the pull's return would have brought it (slideToHoldSeat); the ask that pull's clock was to make is made in
    // that step too, since the clock is ended and the hold's own readings ask nothing. An end is asked again only
    // from standing, so a scroll toward rows that are on their way, at an end that is away or known, is never
    // capped. The gesture's clock and its ask go over the gap that is drawn, and the return is the slide
    const drawEndElastic = (end, before = null) => {

        if ((isEndFixed(end) && !endStateRef.current.lifted) ? !insideEndState(end) : !endOwnsActivity(end)) {
            tellEnd({type: 'scrolled', end, read: 'stretch', travel: 0, drawn: 0})
            return
        }

        const
            { isH, axis, viewportDim, viewportEdge } = endGeometry(end),
            mark = measureEndMark(end),
            past = viewportEdge - mark,
            held = otherEndHolds(end),
            gap = held ? 0 : Math.max(past, 0),
            cap = endElasticCap(viewportDim),
            stretch = endStretchAt(readEnd(), end),
            moved = gap - stretch.drawn,
            state = endStateRef.current[end]

        if (before !== null) {

            const edgeBefore = (end == 'tail') ? before + viewportDim - axis : axis - before

            tellEnd({type: 'restRead', end, short: isShortOfRest(edgeBefore - mark), moving: true})

        }

        if (gap > 0) closeOtherEnd(end)

        if (held || (moved <= 0)) {
            tellEnd({type: 'scrolled', end, read: 'stretch', travel: elasticTravelAt(gap, cap), drawn: gap})
            if (insideEndState(end) && !gap && !Number.isInteger(axis)) settleAxisAtEnd(end)
            return
        }

        if ((endStateRef.current.lifted || insideEndState(end)) && readArrival(end, false)) {

            clearTimeout(state.gestureTimeoutID)
            state.gestureTimeoutID = null

            if (stretch.drawn) slideToHoldSeat(end, (end == 'tail') ? -stretch.drawn : stretch.drawn)

            if (isAskOwed(readEnd(), end) && !isEndFixed(end) && insideEndState(end)) reaskEnd(end)

            return

        }

        const
            travel = stretch.travel + moved,
            damped = elasticGapAt(travel, cap),
            along = Math.ceil(gap - Math.max(damped, stretch.drawn)),
            position = axis + ((end == 'tail') ? along : -along)

        setAxisPosition(isH ? position : 0, isH ? 0 : position)

        tellEnd({type: 'scrolled', end, read: 'stretch', travel, drawn: gap - along})

    }

    // the elastic's numbers, read again from where the content stands: the scroller has moved the transform itself
    // (a pull it took, a return, an arrival, a slide taken up) or a resize has moved the viewport's edge, and the
    // next scroll event is measured from there
    const readEndElastic = (end) => {

        if (isEndFixed(end) ? !insideEndState(end) : !endOwnsActivity(end)) {
            tellEnd({type: 'scrolled', end, read: 'stretch', travel: 0, drawn: 0})
            return
        }

        const
            { viewportDim, viewportEdge } = endGeometry(end),
            past = viewportEdge - measureEndMark(end),
            gap = otherEndHolds(end) ? 0 : Math.max(past, 0)

        if (gap > 0) closeOtherEnd(end)

        tellEnd({type: 'scrolled', end, read: 'stretch', travel: elasticTravelAt(gap, endElasticCap(viewportDim)), drawn: gap})

    }

    // A stretch is drawn between pixels, and a pull back that the browser takes over (takeEndInput) scrolls on from
    // there. The axis is put on its whole pixel, toward the content, once the viewport is at the mark or inside it:
    // by less than a pixel, in its turn of the queue, read again as it runs. Where the two rests are one
    // (restsAreOne) the whole pixel is the seat, read from this end's mark, whichever end settles, and nothing is
    // settled while the other end is out: the axis is that end's stretch
    const settleAxisAtEnd = (end) => {

        const settleTask = async () => {

            try {

                if (!viewportRef.current || !insideEndState(end)) return

                const
                    { isH, axis, viewportEdge, axisAt } = endGeometry(end),
                    mark = measureEndMark(end),
                    one = restsAreOne(),
                    whole = one ? axisAt(mark) : axis,
                    position = (end == 'tail') ? Math.ceil(whole) : Math.floor(whole)

                if ((viewportEdge > mark) || (position === axis)) return

                if (one) {

                    const other = (end == 'tail') ? 'head' : 'tail'

                    if (endGeometry(other).viewportEdge > endMarkAt(readEnd(), other)) return

                }

                setAxisPosition(isH ? position : 0, isH ? 0 : position)

            } finally {

                requestIntersectionsConnect()

            }

        }

        DOMManipulationQueue.enqueue(settleTask).catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'settleAxisAtEnd', errorMessage(error), [end])

        })

    }

    // An element between the input's target and the viewport that can itself scroll the way the input goes: the
    // input is that element's (a scrolling area inside a row), as the browser would have it
    const scrollsWithin = (target, delta) => {

        const isH = orientationRef.current == 'horizontal'

        for (let element = target; element && (element !== viewportRef.current); element = element.parentElement) {

            const
                room = isH ? (element.scrollWidth - element.clientWidth) : (element.scrollHeight - element.clientHeight),
                position = isH ? element.scrollLeft : element.scrollTop

            if ((room <= 0) || !((delta < 0) ? (position > 0) : (position < room))) continue

            const overflow = getComputedStyle(element)[isH ? 'overflowX' : 'overflowY']

            if ((overflow == 'auto') || (overflow == 'scroll')) return true

        }

        return false

    }

    // A pull that starts at the mark of an end that takes input (takesInputAt: it stands, open or fixed by the host)
    // is the scroller's, taken before the browser scrolls for it: the browser's own answer to a scroll past the mark
    // is one the elastic can only follow, a frame behind (the scroll is drawn, then the axis is moved under it).
    // Taken, the input moves the transform alone (stretchEnd), and the scroll position stays where it is. It is read
    // at the moment of the input: the end takes input, the viewport is at the end (not short of its rest there:
    // isShortOfRest, the one reading of that) and the input goes outward along the list, with nothing between its
    // target and the viewport to scroll instead. While a stretch stands every input is the scroller's, until one
    // goes back past the mark: that one, and what follows it, is the browser's, which scrolls on from where the
    // content is. A viewport found past an end's mark is that end's stretch only where the record's activity is
    // at that end (activityIsAt). Anywhere else a scroll put it there whose event has not come yet: the input is
    // left to the browser, and the scroll is judged when it is heard, as an arrival where it is one. An input that
    // cannot be cancelled and one that arrives while a task has the queue are left to the browser as they were:
    // the list is never made to wait for a pull. So is one the viewport hears passively (canTakeEndInputRef): the
    // browser ignores a cancel asked there and scrolls, and a stretch drawn for that input would be drawn beside
    // the scroll.
    // Under a hold the input is the momentum the hold absorbs, and is left to it, but for a wheel that begins a
    // gesture (begins, onEndWheel): a pull made at the held end, where the hold keeps the viewport on the mark. The
    // hold is ended for it (the record is told: pulled) and the pull is taken, in that event. A wheel that begins a
    // gesture and is not taken (it goes across the list, or something under it scrolls) leaves the hold as it is.
    // Nothing is taken at the other end under a hold: a wheel that goes outward there goes away from the held end
    // and has ended the hold before it is read here, and the record's activity is not at that end
    const takeEndInput = (event, delta, across, begins = false) => {

        if (!canTakeEndInputRef.current) return

        const held = isScrollingHeld()

        if (!event.cancelable || DOMManipulationQueue.isBusy()) return

        if (held && !begins) return

        for (const end of ['head', 'tail']) {

            if (!takesInputAt(end)) continue

            const
                outward = (end == 'tail') ? delta : -delta,
                gap = endGeometry(end).viewportEdge - measureEndMark(end),
                taken = (gap > 0)
                    ? activityIsAt(end) && (gap + outward > 0)
                    : !isShortOfRest(gap) && (outward > 0) && (Math.abs(across) <= Math.abs(delta)) && !scrollsWithin(event.target, delta)

            if (!taken) continue

            if (held) {
                tellEnd({type: 'pulled', end})
                rereadEndsIfOwed()
            }

            event.preventDefault()

            if (outward) stretchEnd(end, outward)

            return

        }

    }

    // The stretch of a taken input, a task of the queue like every other act on the list; the queue is idle when an
    // input is taken, so it runs in the input's own event. Outward, the input is added to the travel the gap stands
    // for and drawn on the curve; back toward the content, it is drawn one for one, as far as the mark. A slide
    // still under way is taken up first, so the stretch goes on from where the content is drawn. The gap is read
    // from the list as the task runs, and the return is left to the reading every scroll event takes: it is made
    // when the input has faded, and an open end is asked again then, as after a pull the browser made
    const stretchEnd = (end, outward) => {

        const stretchTask = async () => {

            try {

                if (!viewportRef.current || isScrollingHeld() || !takesInputAt(end)) return

                foldSlide()

                const
                    { isH, viewportDim, viewportEdge, axisAt } = endGeometry(end),
                    mark = measureEndMark(end),
                    gap = viewportEdge - mark

                if (isShortOfRest(gap)) return

                const
                    cap = endElasticCap(viewportDim),
                    stretched = (outward > 0)
                        ? Math.max(elasticGapAt(elasticTravelAt(gap, cap) + outward, cap), gap)
                        : Math.max(gap + outward, Math.min(gap, 0)),
                    position = axisAt(mark + stretched)

                setAxisPosition(isH ? position : 0, isH ? 0 : position)

                readEndElastic(end)
                readViewportAtEnd(end, true)
                readEndIndicators()

            } finally {

                requestIntersectionsConnect()

            }

        }

        DOMManipulationQueue.enqueue(stretchTask).catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'stretchEnd', errorMessage(error), [end])

        })

    }

    const onEndScroll = (before = null) => {

        drawEndElastic('head', before)
        drawEndElastic('tail', before)

        readViewportAtEnd('head', true)
        readViewportAtEnd('tail', true)

        readEndIndicators()

    }

    // The record is told first, and what it held as owed is taken with that. A held viewport is read by nothing
    // here (readViewportAtEnd): a reading that is owed stays owed under a hold (endMachine: reread), and the end
    // scrolling is held at has a reading of its own (readHeldEnd). A reading owed with an ask is the reading of the
    // pull whose clock was stopped or refused, made late: it is made as a pull's is, so the pull's clock is armed
    // only if the viewport is still past the mark, the record refuses it as it would any pull's, and the ask is the
    // clock's to make. Where a pull's reading would not be taken (the end is being asked already) and at an end the
    // host has fixed, the reading asks nothing. What is owed is read before the tell that takes it
    const rereadEnds = () => {

        const
            askOwed = {head: isAskOwed(readEnd(), 'head'), tail: isAskOwed(readEnd(), 'tail')},
            asks = (end) => askOwed[end] && !isEndFixed(end) && insideEndState(end)

        tellEnd({type: 'reread'})

        readViewportAtEnd('head', asks('head'))
        readViewportAtEnd('tail', asks('tail'))

        readEndIndicators()

    }

    // The reading the record holds as owed (endMachine: a return stopped, a past whose place was taken, a clock the
    // record does not name, a mark carried with its rows), taken where what stood in its way has ended: a hold
    // released, a slide finished, a return that found nothing to return. Input and the scrolling mode's end take it
    // with their own
    const rereadEndsIfOwed = () => {

        if (isReadingOwed(readEnd()) && viewportRef.current) rereadEnds()

    }

    // The queue's last waiting task has ended: every change to the list is a task of the queue, so this follows each
    // of them, the fill that carried a mark with its rows (carryEndMarks) among them, whichever caller took its
    // placeholders down and whether or not an answer's end came after it. A reading owed with nothing in its way is
    // taken here; under a return or a pull out it stays owed and is taken where that ends. Under a hold the end it
    // is held at is read here where a reading is owed there (readHeldEnd): its rows have been carried, and the hold
    // is ended or seated again by what the fill left. A reading owed at the other end stays owed through the hold
    readEndsAtDrainRef.current = () => {

        try {

            const held = endHeld(readEnd())

            if (held && isReadingOwedAt(readEnd(), held) && viewportRef.current) readHeldEnd(held)

            if (isIdle(readEnd())) rereadEndsIfOwed()

        } catch (error) {

            reportError(callbacksRef, 'readEndsAtDrain', errorMessage(error), [])

        }

    }

    // an end the rest reads: its data has ended and it is not entered, the viewport is at it, and the tail does not
    // wait for the head (as its entry on its own answer does not)
    const isEndReadAtRest = (end) => {

        if (endOwnsActivity(end) || !isQuietAt(directionAt(end)) || !isViewportAtEnd(end)) return false

        return !((end == 'tail') && tailWaitsForHead())

    }

    // Where the viewport comes to rest: as the scrolling mode ends, as a slide of the axis finishes, and as a hold
    // runs out. An end whose data has ended is entered by the answer that ended it only where that answer finds the
    // viewport (onRunEnded), and nothing else reads an end that does not stand: so an end that is known and not
    // entered is entered where the viewport rests at it, whatever brought it there. Nothing is under way at either
    // end, or the viewport is not at rest and what is under way reads the rest as it ends.
    // The viewport's rest is not yet the scroller's. The observers report a crossing after the scroll that made it
    // has ended, and the overflow they report brings the axis to the end's row before it enters the end: an end
    // entered ahead of that report stands a row short of the axis, and stands the overflow off. So the rest enters
    // nothing itself. It asks the observers to report the layout as it stands, and the reading is made as that
    // report is evaluated (restOwed, readEndsAsReported)
    const readEndsAtRest = () => {

        if (!viewportRef.current || !isIdle(readEnd())) return

        if (!isEndReadAtRest('head') && !isEndReadAtRest('tail')) return

        endStateRef.current.restOwed = true

        requestIntersectionsReport()

    }

    // The rest's reading, made as the report it asked for is evaluated (evaluateIntersections). A report short of a
    // trigger is still arriving. Where the evaluation has put the queue to work the layout has yet to change, and
    // the report is asked for again behind the queue. A scroll begun since, or something under way at an end, reads
    // its own rest as it ends. The head first, as the tail's floor reads it
    const readEndsAsReported = () => {

        if (!endStateRef.current.restOwed || !viewportRef.current) return

        if (intersectionsMapRef.current.size < 7) return

        if (DOMManipulationQueue.isBusy()) {

            requestIntersectionsReport()
            return

        }

        endStateRef.current.restOwed = false

        if (immediateIsScrollingRef.current || !isIdle(readEnd())) return

        for (const end of ['head', 'tail']) {

            if (isEndReadAtRest(end)) enterEndState(end, true, true)

        }

    }

    // the scrolling mode's end reads the viewport: one a gesture has left past a mark is read here. A scroll made as
    // the scrolling ended, whose scroll event the reset of the scroll position has left with nothing to report, is a
    // gesture nothing else will read: it is read first, as its event would have been. No return ends here: a return
    // is a slide of the axis, which scrolls nothing, and its own end is the one thing that follows it. The viewport
    // is at rest here, and where it rests is read for the scroll that comes next (readEndRests)
    const onEndScrollingModeEnd = (scrollUnheard) => {

        if (scrollUnheard) onEndScroll()

        endStateRef.current.lifted = false

        rereadEnds()
        readEndRests()

        // A rest that follows a rest before the observers have answered the first waits for that answer: asking again
        // drops the report on its way. Where every frame brings a rest (a wheel whose scroll ends in the frame that
        // reports it, then the reset of the scroll position) no report would ever be delivered, and an end known
        // and not entered would stay so under the viewport for as long as the wheels came. A scroll heard here has
        // moved the list since that report was made, and asks again
        if (!scrollUnheard && endStateRef.current.restOwed && isIntersectionsReportOwed()) return

        readEndsAtRest()

    }

    // A gesture past the mark asks that end once more, and the content is brought back to the mark by a slide of the
    // axis: the gesture into the end is the user asking for more. Nothing is placed at the end for that ask: the
    // end indicator reads the searching text while it is out and the viewport is still past the mark (reaskEnd). Rows
    // answered are added at the end and leave the state (leaveEndState). An empty or failed answer stands the state
    // up again on the mark it kept, and a viewport the answer finds past it is returned by a reading that does not ask
    // again. This is the timer's end: a gesture's sends its ask, and any other takes the reading again. An end the
    // host has fixed (operations.fixedEnds) is not asked: its gesture is brought back by the reading that asks nothing.
    // So is the gesture at an end that came to be asked under its clock (the host called its fill): the ask there is
    // out already, and the viewport is not left past the mark for as long as the host takes to answer.
    // The timer's turn follows no input, so no input's end will read after it: where it leaves the record idle, a
    // reading left owed is taken here
    const bringBackToEndMark = (end, ask) => {

        endStateRef.current[end].gestureTimeoutID = null

        if (!viewportRef.current) return

        if (!ask || isEndFixed(end)) readViewportAtEnd(end, false, false, true)
        else if (insideEndState(end)) reaskEnd(end)
        else if (isEndAsking(readEnd(), end)) readViewportAtEnd(end, false, false, true)
        else tellEnd({type: 'gestureEnded', end, part: 'clock', ask: false, finger: endStateRef.current.touches.size > 0})

        if (isIdle(readEnd())) rereadEndsIfOwed()

    }

    // The bring-back of a viewport past the mark, where the end stands: made inside a task of the queue (the
    // re-ask's, the return's). A reading taken in the meantime would bring the viewport back a second time, so its
    // timer is taken up here. The content is slid back by the transform (slideToEndMark), at an end the host has
    // fixed and at one it has not: no return scrolls the viewport. None is made under a held touch: the list stays where the
    // finger holds it, and the touch's end reads the viewport (onEndTouchEnd). A return that finds the viewport
    // inside the mark ends with nothing started, so nothing of its own will end later: a reading left owed while it
    // waited its turn is taken here. A return that leaves before that (the end no longer stands or is no longer the
    // record's, a touch holds the list) takes it where the clock's end told above leaves the record idle; where a
    // pull still stands under the finger, the touch's end reads
    const glideToEndMark = (end) => {

        const state = endStateRef.current[end]

        clearTimeout(state.gestureTimeoutID)
        state.gestureTimeoutID = null
        tellEnd({type: 'gestureEnded', end, part: 'clock', ask: false, finger: endStateRef.current.touches.size > 0})

        if (!viewportRef.current) return

        if (!endStands(end) || endStateRef.current.touches.size) {
            if (isIdle(readEnd())) rereadEndsIfOwed()
            return
        }

        const
            mark = measureEndMark(end),
            { viewportEdge } = endGeometry(end)

        if (viewportEdge <= mark) tellEnd({type: 'scrolled', end, read: 'clock', mark, past: false, armed: false, ask: false})
        if (viewportEdge <= mark) rereadEndsIfOwed()
        if (viewportEdge <= mark) return

        slideToEndMark(end)

    }

    // The return of an end's stretch, whichever drew it: an input the scroller took, or a scroll the browser made.
    // The axis is put where the viewport's edge is on the mark, on a whole pixel, at once: the list is at rest there
    // for everything that reads it. What the user sees is the slide: the transform is drawn from where the content
    // stood to where it now is, by the browser, with no scroll and no write of ours between its two ends. The gap is
    // still drawn while it runs, so the indicator stands until the slide's own end, which is the one thing that
    // follows it
    const slideToEndMark = (end) => {

        foldSlide()

        const
            { isH, axis, axisAt } = endGeometry(end),
            rest = axisAt(measureEndMark(end)),
            position = (end == 'tail') ? Math.ceil(rest) : Math.floor(rest)

        setAxisPosition(isH ? position : 0, isH ? 0 : position)

        readEndElastic(end)
        readEndRests()

        const slide = slideAxis(isH ? axis - position : 0, isH ? 0 : axis - position, END_RETURN)

        endStateRef.current.sliding = {end, slide}
        tellEnd({type: 'gestureEnded', end, part: 'return', target: position})

        slide.finished.then(() => {

            if (endStateRef.current.sliding?.slide !== slide) return

            endStateRef.current.sliding = null
            tellEnd({type: 'returned'})
            rereadEndsIfOwed()
            readEndsAtRest()

            if (viewportRef.current) readEndIndicators()

        }, () => {})

    }

    // A slide under way is taken up where it has reached: the axis is put where the slide draws the content at this
    // moment, and the slide is ended, so the content does not move as the hand takes it. What is left of the slide
    // is read before it is ended
    const foldSlide = () => {

        const sliding = endStateRef.current.sliding

        if (sliding === null) return false

        const left = readAxisSlide()

        endStateRef.current.sliding = null
        sliding.slide.cancel()
        tellEnd({type: 'input'})

        setAxisPosition(axisPositionRef.current.x + left.x, axisPositionRef.current.y + left.y)

        readEndElastic(sliding.end)

        return true

    }

    // Input during a bring-back. The user's hand has the list: the slide is taken up where it has reached
    // (foldSlide), in the event itself, not on a turn of the queue, since the hand does not wait. The viewport is
    // read again, so one the input leaves past a mark is brought back when the input is over; so is it where the
    // record holds a reading as owed. A slide that runs under a hold is not taken up (readHeldEnd): the input is the
    // momentum the hold absorbs, no hand has the list, and the slide runs whole
    const yieldBringBack = () => {

        if (!viewportRef.current) return

        const folded = !isScrollingHeld() && foldSlide()

        if (!folded && !isReadingOwed(readEnd())) return

        rereadEnds()

    }

    // The writer follows the record. The declared end state ends an activity with the end that owned it (endMachine:
    // the tie), in the step that end is left, and where another activity takes its place (taken: the record holds
    // one), and hands what it stopped naming to this, inside that step: what the scroller keeps of the activity is
    // ended here, so that no clock, stretch or return outlives its end, or runs on beside what took its place.
    // Only what the record named is ended: the slide of a return that has started. A hold is not ended here: what
    // it does to the viewport follows the record by a follower of its own, in the same step (followHold).
    // The stretch is the record's own, and goes there in the same step (endMachine). A slide whose end is left
    // leaves the content where it is, as input leaves it (foldSlide); one whose place is taken is ended where it was
    // going, on the mark the axis already has (slideToEndMark), since what took its place stands on a mark. The
    // viewport is not read here: the caller is part way through its own change to the list. The record holds that
    // reading as owed (endMachine: owed), for a return stopped here and for a past whose place was taken, since its
    // end still stands: the next input takes the reading (yieldBringBack), or the end of what took the place
    // (rereadEndsIfOwed), or the scrolling mode's end
    const stopEndedActivity = (ended, taken) => {

        const
            state = endStateRef.current,
            viewport = viewportRef.current

        if (ended.at == 'past') {

            const atEnd = state[ended.end]

            clearTimeout(atEnd.gestureTimeoutID)
            atEnd.gestureTimeoutID = null

        } else if ((ended.at == 'held') || !viewport) {

            return

        } else if (ended.target !== null) {

            if (state.sliding?.end == ended.end) {
                if (taken) {
                    state.sliding.slide.cancel()
                    state.sliding = null
                } else {
                    foldSlide()
                }
            }

        }

    }

    // An end has been stood down (endsStoodDown): the observers are asked to report the layout as it stands, and the
    // evaluation reads the cradle against the viewport as on any report. A viewport the end's standing held past the
    // cradle, or left on rows fewer than its room, is followed from there, in the sequence of the report and not by a
    // wait
    const readCradleAfterStandDown = () => requestIntersectionsReport()

    // How the viewport hears a wheel and a finger's moves follows the record. They can be cancelled only by a
    // listener that is not passive, and the browser waits for such a listener before it scrolls. The one input the
    // scroller cancels is a pull at the mark of an end that takes input, so the two are heard that way while an end
    // takes input and passively otherwise: a scroll that no end can take is never made to wait. The listeners are
    // changed in the step that changes the reading (the record's input follower), in the task that moved the record,
    // so the first input after an end comes to stand can be cancelled, and the first after it is left is heard
    // passively. The component calls this once as it mounts, and takes off what stands as it unmounts. The take is
    // told how the viewport hears (canTakeEndInputRef), and cancels nothing it hears passively. When the listeners
    // were last changed is kept with them (since): a browser learns of the change some frames after it is made
    const hearEndInput = () => {

        const
            viewport = viewportRef.current,
            heard = endInputListenersRef.current,
            takesEndInput = anEndTakesInput(readEnd())

        if (!viewport || (heard?.takesEndInput === takesEndInput)) return

        if (heard) {
            viewport.removeEventListener('wheel', heard.onEndWheel)
            viewport.removeEventListener('touchmove', heard.onEndTouchMove)
        }

        const options = { passive: !takesEndInput }

        viewport.addEventListener('wheel', onEndWheel, options)
        viewport.addEventListener('touchmove', onEndTouchMove, options)
        endInputListenersRef.current = { takesEndInput, onEndWheel, onEndTouchMove, since:performance.now() }
        canTakeEndInputRef.current = takesEndInput

    }

    followEnd(stopEndedActivity, dropEndMark, readCradleAfterStandDown, hearEndInput, followHold)

    // A wheel along the list's axis is input; one across it, or a pinch, does not scroll this list. A wheel measured
    // in pixels is offered to the take, whichever way it goes: one across the list is still the scroller's while a
    // stretch stands.
    // A wheel begins a gesture where the browser says so or the stream does, and no browser is asked for by name. A
    // browser that offers a gesture's first wheel to be cancelled and not its momentum's says it: the wheel can be
    // cancelled and the one before it, heard as this one is, could not. A browser that offers every wheel says
    // nothing by that, and there the stream does: no input has been heard for the quiet window. A wheel that cannot
    // be cancelled begins nothing the scroller can take.
    // A wheel the browser had in hand as the viewport came to hear it so is not offered, whatever stream it is of:
    // for one quiet window from that change (hearEndInput) a wheel's offer says nothing, and a pull begins there by
    // the stream alone.
    // Every wheel along the axis is input, and is told to the record before anything is asked of it (wheeled): one
    // away from the end scrolling is held at ends the hold, whether or not it can be cancelled, whatever it is
    // measured in and however the viewport hears it. What that hold left owed is read in this event, where the wheel
    // yields (yieldBringBack), with this wheel already counted as input: a clock that reading arms waits for the
    // wheel to fade. The wheel that ended a hold is the browser's, and is not offered to the take: with no hold
    // standing the take would read it at the other end, as a pull begun there
    const onEndWheel = (event) => {

        const
            state = endStateRef.current,
            isV = orientationRef.current == 'vertical',
            delta = isV ? event.deltaY : event.deltaX

        if (event.ctrlKey) return

        const
            begins = event.cancelable && ((state.wheelOffered === false) || (quietWindowLeft() <= 0)),
            held = isScrollingHeld()

        if (delta) {

            state.wheelOffered = (canTakeEndInputRef.current && (performance.now() - endInputListenersRef.current.since >= shortMomentumFadeRef.current)) ? event.cancelable : null
            state.inputAt = performance.now()
            state.lifted = false

            tellEnd({type: 'wheeled', toward: (delta > 0) ? 'tail' : 'head'})

            yieldBringBack()

        }

        if ((held == isScrollingHeld()) && (event.deltaMode === 0)) takeEndInput(event, delta, isV ? event.deltaX : event.deltaY, begins)

    }

    // Every touch event lists the fingers on the screen, wherever they began: the viewport's own are kept only
    // while they are among them, so a finger whose end was never heard is let go at the next touch event heard
    const keepTouchesOnScreen = (event) => {

        const
            { touches } = endStateRef.current,
            onScreen = new Set()

        for (let index = 0; index < event.touches.length; index++) onScreen.add(event.touches[index].identifier)

        for (const identifier of touches) if (!onScreen.has(identifier)) touches.delete(identifier)

    }

    // A touch's events go to the element it began on, and go on going there when that element has left the document
    // (a cell recycled under the finger), where they no longer pass through the viewport: the end of the touch is
    // listened for on its own target.
    // A finger put down on a list that scrolling is held on ends the hold in this event (touched): the list is the
    // hand's from the moment it is touched, and the finger's first move is offered to the take with no hold standing.
    // What the hold left owed is read in this event, where the touch yields (yieldBringBack)
    const onEndTouchStart = (event) => {

        const state = endStateRef.current

        keepTouchesOnScreen(event)

        for (let index = 0; index < event.changedTouches.length; index++) state.touches.add(event.changedTouches[index].identifier)

        state.touchAt = (event.touches.length == 1) ? {id:event.touches[0].identifier, x:event.touches[0].clientX, y:event.touches[0].clientY} : null

        state.inputAt = performance.now()
        state.lifted = false

        event.target.addEventListener('touchend', onEndTouchEnd, {passive:true})
        event.target.addEventListener('touchcancel', onEndTouchEnd, {passive:true})

        tellEnd({type: 'touched'})

        yieldBringBack()

    }

    // A finger's move, measured from where that finger last was and offered to the take as a wheel's travel is. Two
    // fingers on the screen measure nothing: that is a pinch, or a second hand
    const onEndTouchMove = (event) => {

        const
            state = endStateRef.current,
            isH = orientationRef.current == 'horizontal',
            last = state.touchAt,
            touch = event.touches[0]

        state.touchAt = (event.touches.length == 1) ? {id:touch.identifier, x:touch.clientX, y:touch.clientY} : null

        if (!last || !state.touchAt || (last.id !== state.touchAt.id)) return

        const
            dx = last.x - touch.clientX,
            dy = last.y - touch.clientY

        takeEndInput(event, isH ? dx : dy, isH ? dy : dx)

    }

    // A finger lifted. The element is listened to until the last finger on it has gone; the touch has ended when
    // the last of the viewport's fingers has, and that lift is the gesture's last input: the viewport is read now,
    // and what scrolls it from here until scrolling ends is the momentum the finger left (lifted)
    const onEndTouchEnd = (event) => {

        const state = endStateRef.current

        keepTouchesOnScreen(event)

        if (!event.targetTouches.length) {

            event.currentTarget.removeEventListener('touchend', onEndTouchEnd)
            event.currentTarget.removeEventListener('touchcancel', onEndTouchEnd)

        }

        if (state.touches.size) return

        state.inputAt = performance.now()
        state.lifted = true

        if (viewportRef.current) rereadEnds()

    }

    // The re-ask goes through the overflow adjustment, whose answer is the entry's (an inline empty answer at cap 0
    // enters by its inference, as at the trigger). The end memory is cleared inside the task, so that nothing reads
    // the state between the clearing and the ask. The declared end state has the end asked from the gesture's end to
    // the answer, so an adjustment the trigger runs for this end before the task has its turn leaves the task the
    // mark it returns to. The fill sends the ask before it first waits, with nothing placed at the end for it, and
    // the bring-back is made then, before the answer is waited for: a host slow to answer does not keep the viewport
    // out past the end (a viewport that goes out past the mark while the answer is out is read as anywhere the end
    // stands).
    //
    // From the tell to the answer the end is asked on this task's word alone: every reader leaves the end to its ask.
    // A task that fails before its ask is out has made none, and says so where it fails (withdrawEndAsk), or the end
    // would stay asked for good with nothing to answer it
    const reaskEnd = (end) => {

        tellEnd({type: 'gestureEnded', end, part: 'clock', ask: true, finger: endStateRef.current.touches.size > 0})

        const task = async () => {

            assertIntersectionsDisconnect()

            try {

                clearQuietAt(end)

                readEndIndicators()

                const answered = adjustForEndOverflow(end, true)

                glideToEndMark(end)

                await answered

            } catch (error) {

                withdrawEndAsk(end)

                throw error

            } finally {

                requestIntersectionsConnect()

            }

        }

        DOMManipulationQueue.enqueue(task).catch((error) => {

            if (!viewportRef.current) return

            reportError(callbacksRef, 'reaskEnd', errorMessage(error), [end])

        })

    }

    // An end's overflow, and its re-ask: true when the end of the data is there and the state was entered. The fill
    // asks where the end is not known (with the quiet mark standing, an answer that came while the viewport was still
    // short of the end, it asks nothing there), and rows that arrive, or a fetch left open (its answer settles the
    // end when it comes), settle nothing here; rows that the fill itself brought, with no fetch left open, were
    // answered inline, and leave a state standing at that end. A cradle at its potential with
    // nothing to ask for was outrun, not ended: the rows ahead answer that, by the shift the caller measures and the
    // outrun branch on the next observation. A cradle still short after the fill with no fetch open was answered
    // inline with nothing, which is the end
    const adjustForEndOverflow = async (end, onlyIfPast) => {

        try {

            const
                direction = directionAt(end),
                cellsAtEnd = () => (end == 'tail') ? cradleActualRef.current.forwardCells : cradleActualRef.current.backwardCells,
                cellsBefore = cellsAtEnd()

            await fillCradle()

            if (!isFetchOpen(readEnd(), end) && (cellsAtEnd() > cellsBefore)) leaveEndState(end)

            if (cellsAtEnd() > cellsBefore || isFetchOpen(readEnd(), end)) return false

            // the end memory itself is read, not the declared end state: a re-ask waiting its turn behind this
            // task has the end asked already while its memory still stands, and it is the memory that says the
            // host answered here
            if (!quietMarkStandsAt(direction) && !isCradleShortAt(end)) tellEnd({type: 'invalidated', end})
            if (!quietMarkStandsAt(direction) && !isCradleShortAt(end)) return false

            enterEndState(end, onlyIfPast)

            return true

        } finally {

            readEndIndicators()

        }

    }

    // The host's own call of its fill (fetchCradleCells). Each end is asked again: the fill's memory of both is
    // cleared and the declared end state is told the call, which keeps an end that stands on its mark, asked as the
    // host's. What is returned closes the call, when its task has ended: an end the host's ask has nothing out at
    // has no answer to come, so it would be left asked with nothing to end the ask. With placeholders off the fill
    // was answered inline and no answer is told: rows it brought leave the end. With no rows, or nothing asked (no
    // room for an ask, an empty cradle), the end stands as it stood, and the fill's memory of it stands again
    const refetchEnds = () => {

        const
            cellsAt = (end) => (end == 'tail') ? cradleActualRef.current.forwardCells : cradleActualRef.current.backwardCells,
            cellsBefore = {head:cellsAt('head'), tail:cellsAt('tail')},
            close = (end) => {

                if ((endAskedBy(readEnd(), end) != 'host') || isFetchOpen(readEnd(), end)) return

                if (cellsAt(end) > cellsBefore[end]) {

                    leaveEndState(end)
                    return

                }

                tellEnd({type: 'refetched', end, part: 'unasked'})

                markQuiet(directionAt(end), quietReasonAt(directionAt(end)))

            }

        refetchQuietMarks()

        readEndIndicators()

        return () => {

            close('head')
            close('tail')

            readEndIndicators()

        }

    }

    // for getCradleSpecs: at each end, whether the list is in the end state there, and the mark it rests at
    const endStateReport = () => {

        const report = (end) => {

            const
                inside = insideEndState(end),
                slack = endSlack(end)

            if (!inside || !viewportRef.current) return {inside, mark:null, slack, contentEdge:null}

            const
                mark = measureEndMark(end),
                { contentEdge, positionAt } = endGeometry(end)

            return {inside, mark:positionAt(mark), slack, contentEdge:positionAt(contentEdge)}

        }

        return {head:report('head'), tail:report('tail')}

    }

    // The host answered an ask at an end. With rows (a placeholder run's answer that placed some, or the rows the end
    // state's own ask added): a state standing at that end is left. With nothing, or with a failure, from two
    // callers: an answer with placeholders on, which arrives after the fill that asked had returned and takes down
    // what stood at that end for it, and, with placeholders off, the inline fill's empty answer to 'before'. A
    // viewport still bands away from that end has rows to scroll into, and the overflow there enters the state when
    // it arrives: nothing is held short of them. At the end the answer enters the end state (the entry snaps a
    // viewport past the mark, and holds under input), under the other end's hold as under none: the entry takes no
    // hold there, and the hold stays where the input took it. The end memory keeps a failure as it keeps an empty
    // answer, and the state's re-ask is how the host is asked again
    onRunEndedRef.current = (direction, reason) => {

        if (!viewportRef.current) return

        const end = (direction == 'forward')?'tail':'head'

        if (end == 'head') rereadTailAfterHead()

        if (reason == 'rows') {

            leaveEndState(end)
            return

        }

        // the tail's first entry waits for the head's answer as its readings do (tailWaitsForHead): until then its
        // mark is its rows' edge, short of the floor the head's answer may give it, and the snap to that mark takes
        // the viewport off the head's rest before the head's rows are there. The head's answer takes the entry
        // (rereadTailAfterHead). A tail the declared end state has, standing or asked again, takes its answer at once
        if ((end == 'tail') && !endOwnsActivity('tail') && tailWaitsForHead()) return

        if (!isViewportAtEnd(end)) return

        // the answer's reason is the end's memory from here, so the entry's reading of the indicator has it (a failed
        // answer reads as failed at once); the answer's caller marks again after the snap the entry may make
        markQuiet(direction, reason)

        enterEndState(end, true)

    }

    // the viewport's leading edge at or past the first head row, or its trailing edge at or past the last tail row
    const isViewportAtEnd = (end) => {

        const
            isH = orientationRef.current === 'horizontal',
            viewport = viewportRef.current,
            axis = isH ? axisPositionRef.current.x : axisPositionRef.current.y,
            scrollPos = isH ? viewport.scrollLeft : viewport.scrollTop

        if (end == 'head') {

            // the head repositioning rests the viewport a pixel past the axis: with no head row the boundary is the
            // axis itself
            return scrollPos <= (axis - headRowsDimension() + 1)

        }

        const
            tailDim = isH ? tailblockRef.current.offsetWidth : tailblockRef.current.offsetHeight,
            vpDim = isH ? viewport.clientWidth : viewport.clientHeight

        return scrollPos >= (axis + tailDim - vpDim - 1)

    }

    // assumes count is correct
    const shiftAxis = (direction, axisShiftCount) => {

        const 
            cradleActual = cradleActualRef.current,
            cradlePotential = cradlePotentialRef.current,
            headblock = headblockRef.current,
            backwardBandList = headBandListRef.current,
            tailblock = tailblockRef.current,
            forwardBandList = tailBandListRef.current,
            leadHeadblockBand = leadHeadblockBandRef.current,
            leadTailblockBand = leadTailblockBandRef.current

        if (direction == 'forward') {

            // moves axis forward,  by moving bands from forwardBands to backwardBands
            for (let count = 1; count <= axisShiftCount; count++ ) {

                const 
                    forwardFirstBand = forwardBandList.shift(), // get the band to move
                    forwardNextBand = forwardBandList[0], // next in line, to replace moved band
                    backwardFirstBand = backwardBandList.at(-1) // for insert moved band before

                backwardBandList.push(forwardFirstBand) // add moved band

                const bandContainerCount = forwardFirstBand.childElementCount
                cradleActual.forwardBands--
                cradleActual.forwardCells -= bandContainerCount
                cradleActual.backwardBands++
                cradleActual.backwardCells += bandContainerCount

                // move axis forward
                backwardFirstBand && leadHeadblockBand.before(backwardFirstBand) // move down to make room 
                // move band from backward to forward, axis backward
                leadHeadblockBand.append(forwardFirstBand) // replace with new band

                forwardNextBand && leadTailblockBand.append(forwardNextBand) // replace moved band with next band

                if (orientationRef.current == 'vertical') {

                    const 
                        currentPx = axisPositionRef.current.y,
                        movedHeight = forwardFirstBand.offsetHeight

                    setAxisPosition(0,currentPx + movedHeight, 'forward shift') // PIXEL
                    keepEndMarksUnderShift(movedHeight)

                } else { // horizontal}

                    const 
                        currentPx = axisPositionRef.current.x,
                        movedWidth = forwardFirstBand.offsetWidth

                    setAxisPosition(currentPx + movedWidth,0)
                    keepEndMarksUnderShift(movedWidth)

                }

            }

        } else { // 'backward'

            if (!backwardBandList.length) { // beginning of available cradle bands

                if (orientationRef.current == 'vertical') {
                    setAxisPosition(0,viewportRef.current.scrollTop - 1) // PIXEL
                } else {
                    setAxisPosition(viewportRef.current.scrollLeft - 1, 0) 
                }

                return
            }

            for (let count = axisShiftCount; count >=1; count--) {
                const
                    backwardFirstBand = backwardBandList.pop(), // get the first band to move
                    backwardNextBand = backwardBandList.at(-1), // next in line, for shift to replace first
                    forwardFirstBand = forwardBandList[0] // for insert moved band after

                // move forward band out of the way of the incoming backward band
                forwardFirstBand && leadTailblockBand.after(forwardFirstBand)
                // insert new band in forward list
                leadTailblockBand.append(backwardFirstBand) // replace with new band
                // record moved band in forward list
                forwardBandList.unshift(backwardFirstBand) // add moved band
                // move next band into moved band's place
                backwardNextBand && leadHeadblockBand.append(backwardNextBand) 

                const bandContainerCount = backwardFirstBand.childElementCount
                cradleActual.forwardBands++
                cradleActual.forwardCells += bandContainerCount
                cradleActual.backwardBands--
                cradleActual.backwardCells -= bandContainerCount

                // move axis backward
                if (orientationRef.current == 'vertical') {

                    const 
                        currentPx = axisPositionRef.current.y,
                        movedHeight = backwardFirstBand.offsetHeight

                    setAxisPosition(0,currentPx - movedHeight, 'backward shift')
                    keepEndMarksUnderShift(-movedHeight)

                } else { // horizontal

                    const 
                        currentPx = axisPositionRef.current.x,
                        movedWidth = backwardFirstBand.offsetWidth

                    setAxisPosition(currentPx - movedWidth, 0)
                    keepEndMarksUnderShift(-movedWidth)

                }

            }

        }

        trimCradle()

        updateCurrentAxisReferenceID()

    }

    return {
        evaluateIntersections, followViewport, bringOutrunCradle, onEndScroll, onEndScrollingModeEnd, hearEndInput, onEndTouchStart,
        endStateReport, readEndsAfterResize, refetchEnds,
    }

}

export default useIntersections