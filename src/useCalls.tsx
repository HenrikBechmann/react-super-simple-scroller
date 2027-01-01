// useCalls.tsx
// copyright (c) 2025-present Henrik Bechmann, Toronto, Licence: MIT

import React, {FC} from 'react'

import { createPortal } from 'react-dom'

import { createContainer, createBand, isValidID, isReservedID, reportError, reportWarning } from './utilities'
import { restoreCellScroll } from './cellScroll'

/*
    - calls available to host
    has,
    insert,
    remove,
    move,
    replace,
    getCradleIDList,
    getCradleSpecs,
    fetchCradleCells,
    restoreScrollPositions,
    dispatchEvent,
*/

const useCalls = ({

    runwayBandsRef,

    DOMManipulationQueueRef,

    scrollerName,

    operationsRef,

    portalIDListRef,
    cellPortalListRef,
    cellDataListRef,
    portalContainerMapRef,

    spacingRef,
    scrollTopRef,
    scrollLeftRef,
    writeScrollPosition,

    viewportRef,
    headblockRef,
    tailblockRef,
    headBandListRef,
    tailBandListRef,
    leadHeadblockBandRef,

    cradleActualRef,
    cradlePotentialRef,
    cellDimensionsRef,
    viewportDimensionsRef,
    orientationRef,
    layoutRef,
    currentAxisReferenceIDRef,

    setPortalRenderList,
    updateCurrentAxisReferenceID,
    trimCradle,
    fillCradle,
    followViewport,
    bringOutrunCradle,
    reset,
    callbacksRef,
    assertIntersectionsDisconnect,
    requestIntersectionsConnect,
    bandMutationObserverRef,
    cellScrollsRef,
    placeholdersRef,
    withdrawPlaceholders,
    openingStands,
    refetchEnds,
    placeholderReport,
    endStateReport,

}) => {

    const DOMManipulationQueue = DOMManipulationQueueRef.current

    // a structural call takes down every placeholder run before its edit, and with them the reason an axis standing
    // inside a run deferred its trim. The trim is taken once the call's rows have moved, so that the edit reads the
    // cradle the host sees, and before the call's fill; the rows it takes leave the render with it. The call then ends
    // as every task that moves the cradle does (followViewport), whatever its edit answered: the withdrawal and the
    // trim leave room at the ends whether or not a row moved
    const trimAfterCall = () => {

        const cellCount = cellPortalListRef.current.length

        trimCradle()

        if (cellPortalListRef.current.length != cellCount) setPortalRenderList([...cellPortalListRef.current])

    }

    const insert = async (cellPack: {id:any, component:FC }, targetReferenceID: any, position: 'before' | 'after' = 'before') => {

        const doInsert = async (cellPack, targetReferenceID, position) => {

            if ( !( (cellPack != null) && (typeof cellPack == 'object') && 
                    React.isValidElement(cellPack.component) && 
                    (isValidID(cellPack.id)) ) )
            {
                reportError(callbacksRef, 'insert', 'insert must have a valid cellPack argument', [cellPack, targetReferenceID, position])
                return false
            }

            if (!isValidID(targetReferenceID)) {
                reportError(callbacksRef, 'insert', 'insert targetReferenceID must be a valid ID', [cellPack, targetReferenceID, position])
                return false
            }

            if (!['before','after'].includes(position)) {
                reportError(callbacksRef, 'insert', 'insert position must be either "before" or "after"', [cellPack, targetReferenceID, position])
                return false
            }

            if (portalContainerMapRef.current.has(cellPack.id)) {
                reportError(callbacksRef, 'insert', 'insert error: cellPack.id is already in the cradle', [cellPack, targetReferenceID, position])
                return false // aleady included
            }

            const targetPos = portalIDListRef.current.indexOf(targetReferenceID)

            if (targetPos === -1) {
                reportError(callbacksRef, 'insert', 'target id is not in the cradle', [cellPack, targetReferenceID, position])
                return false // no target for positioning
            }

            assertIntersectionsDisconnect()

            const
                cradleActual = cradleActualRef.current,
                portalIDList = portalIDListRef.current,
                cellDataList = cellDataListRef.current,
                portalContainerMap = portalContainerMapRef.current,
                cellPortalList = cellPortalListRef.current

            // --- calculate insert position

            const insertPos = 
                (position == 'before')
                    ? targetPos
                    : targetPos + 1

            if ((targetPos) < cradleActual.backwardCells) {

                cradleActual.backwardCells++

            } else {

                cradleActual.forwardCells++

            }

            // --- insert new cell data into lists

            cellDataList.splice(insertPos, 0,cellPack)
            portalIDList.splice(insertPos, 0, cellPack.id)

            // --- create new container and portal

            const newContainer = createContainer(
                cellPack.id, 
                cellDimensionsRef.current, 
                cradleActual.cellsPerBand, 
                orientationRef.current, 
                layoutRef.current
            )
            
            portalContainerMap.set(cellPack.id, newContainer)

            const newPortal = createPortal(cellPack.component, newContainer, cellPack.id)
            
            cellPortalList.splice(insertPos, 0, newPortal)

            // --- push containers forward from insert point to make room for insert container

            const 
                { cellsPerBand } = cradleActual,
                targetContainer = portalContainerMap.get(targetReferenceID)

            if ((targetPos) <= cradleActual.backwardCells - 1) { // adjust head bands

                // --- adjust head bands

                const
                    headBandList = headBandListRef.current,
                    firstBand = headBandList[0]

                // create a first band if necessary to receive the outer displacement
                if (firstBand.childElementCount === cellsPerBand) { // first band is full

                    const 
                        newBand = createBand(orientationRef.current, layoutRef.current, cellsPerBand,
                            spacingRef.current, bandMutationObserverRef.current)

                    headblockRef.current.prepend(newBand)
                    headBandList.unshift(newBand)

                    cradleActual.backwardBands++
                    cradleActual.totalBands++

                }

                // read after the unshift above, which moves every head band's index up by one
                const
                    firstHeadbandOffset = cellsPerBand - headBandList[0].childElementCount,
                    targetHeadPos = targetPos, // to be consistent with tail procesing
                    targetBandIndex = Math.ceil(((targetHeadPos + firstHeadbandOffset) + 1)/cellsPerBand) - 1

                if (position == 'before') {
                    targetContainer.before(newContainer)                
                } else { // 'after'
                    targetContainer.after(newContainer)                
                }
                // --- shift containers

                for (let bandindex = 0; bandindex < targetBandIndex; bandindex ++ ) {
                    headBandList[bandindex].append(headBandList[bandindex + 1].firstChild)
                }

            } else { // --- adjust tail bands

                const
                    tailBandList = tailBandListRef.current,
                    firstTailbandOffset = cellsPerBand - tailBandList[0].childElementCount,
                    tailPos = portalIDList.length - cradleActual.forwardCells,
                    targetTailPos = targetPos - tailPos,
                    targetBandIndex = Math.ceil(((targetTailPos + firstTailbandOffset) + 1)/cellsPerBand) - 1,
                    lastBand = tailBandList.at(-1)

                // create a last band if necessary to receive the outer displacement
                if (lastBand.childElementCount === cellsPerBand) { // last band is full

                    const 
                        newBand = createBand(orientationRef.current, layoutRef.current, 
                            cellsPerBand,spacingRef.current, bandMutationObserverRef.current)

                    tailblockRef.current.append(newBand)
                    tailBandList.push(newBand)

                    cradleActual.forwardBands++
                    cradleActual.totalBands++

                }

                if (position == 'before') {
                    targetContainer.before(newContainer)                
                } else { // 'after'
                    targetContainer.after(newContainer)                
                }

                // --- shift containers

                for (let bandindex = tailBandList.length - 1; bandindex > targetBandIndex; bandindex--) {
                    tailBandList[bandindex].prepend(tailBandList[bandindex -1].lastChild)
                }


            } // end of adjust tail bands

            setPortalRenderList([...cellPortalListRef.current])

            trimCradle()

            requestIntersectionsConnect()

            return true

        }


        const result = await DOMManipulationQueue.enqueue(async ()=>{

            withdrawPlaceholders()

            try {

                const result = await doInsert(cellPack, targetReferenceID, position)

                trimAfterCall()

                await followViewport()

                updateCurrentAxisReferenceID()

                return result

            } finally {

                requestIntersectionsConnect()

            }

        }, 'insert')

        return result

    }

    const remove = async (targetReferenceID:any) => {

        const doRemove = (targetReferenceID)=>{

            if (!isValidID(targetReferenceID)) {
                reportError(callbacksRef, 'remove', 'must be valid target referenceID', [targetReferenceID])
                return false
            }

            const 
                targetPos = portalIDListRef.current.indexOf(targetReferenceID)

            if (targetPos === -1) {
                reportWarning(callbacksRef, 'remove', 'target referenceID not found', [targetReferenceID])
                return false // no remove target in cradle
            }

            assertIntersectionsDisconnect()

            const
                portalIDList = portalIDListRef.current,
                cellPortalList = cellPortalListRef.current,
                cellDataList = cellDataListRef.current,
                cradleActual = cradleActualRef.current,
                { cellsPerBand } = cradleActual,
                portalContainerMap = portalContainerMapRef.current,
                targetContainer = portalContainerMap.get(targetReferenceID)

            if (targetPos < cradleActual.backwardCells) { // shift backward containers

                const
                    headBandList = headBandListRef.current,
                    firstHeadBandOffset = cellsPerBand - headBandList[0].childElementCount,
                    targetHeadPos = targetPos,
                    targetBandIndex = Math.ceil((targetHeadPos + firstHeadBandOffset + 1)/cellsPerBand) - 1,
                    targetBand = headBandList[targetBandIndex]

                // the target leaves before the outermost band is tested below, so a band it was the only cell of goes too
                targetContainer.remove()

                for (let bandIndex = targetBandIndex; bandIndex > 0; bandIndex--) {
                    headBandList[bandIndex].prepend(headBandList[bandIndex - 1].lastChild)
                }

                const workingBand = headBandList[0]
                if (workingBand.childElementCount === 0) {

                    workingBand.remove()
                    headBandList.shift()
                    cradleActual.backwardBands--
                    cradleActual.totalBands--

                }

                cradleActual.backwardCells--

            } else { // shift forward containers

                const
                    tailBandList = tailBandListRef.current,
                    firstTailBandOffset = cellsPerBand - tailBandList[0].childElementCount,
                    tailPos = portalIDList.length - cradleActual.forwardCells,
                    targetTailPos = targetPos - tailPos,
                    targetBandIndex = Math.ceil((targetTailPos + firstTailBandOffset + 1)/cellsPerBand) - 1

                targetContainer.remove()

                for (let bandIndex = targetBandIndex; bandIndex < tailBandList.length - 1; bandIndex++) {
                    tailBandList[bandIndex].append(tailBandList[bandIndex + 1].firstChild)
                }

                const lastTailBand = tailBandList.at(-1)
                if (lastTailBand.childElementCount === 0) {

                    lastTailBand.remove()
                    tailBandList.pop()
                    cradleActual.forwardBands--
                    cradleActual.totalBands--

                }

                cradleActual.forwardCells--

            }

            portalContainerMap.delete(targetReferenceID)
            portalIDList.splice(targetPos, 1)
            cellPortalList.splice(targetPos, 1)
            cellDataList.splice(targetPos, 1)

            cradleActual.totalCells--

            setPortalRenderList([...cellPortalListRef.current])

            return true

        }

        const result = await DOMManipulationQueue.enqueue(async () => {

            let result

            withdrawPlaceholders()

            try {

                result = await doRemove(targetReferenceID)

                trimAfterCall()

                await followViewport()

            } finally {

                requestIntersectionsConnect()

            }

            if (result) {

                updateCurrentAxisReferenceID()

                callbacksRef.current?.removed && callbacksRef.current.removed([targetReferenceID])
                
            }

            return result

        }, 'remove')

        return result

    }

    const move = async (sourceReferenceID: any, targetReferenceID: any, position: 'before' | 'after' = 'before') => {

        const doMove = async (sourceReferenceID, targetReferenceID, position) => {

        // parameter validation

            if (!isValidID(sourceReferenceID) || !isValidID(targetReferenceID)) {
                reportError(callbacksRef, 'move', 'both source and target must be valid referenceIDs', [sourceReferenceID, targetReferenceID, position])
                return false
            }

            if (!['before','after'].includes(position)) {
                reportError(callbacksRef, 'move', 'position must be "before" or "after"', [sourceReferenceID, targetReferenceID, position])
                return false
            }

            if (sourceReferenceID === targetReferenceID) {
                reportError(callbacksRef, 'move', 'source and target referenceIDs cannot be equal', [sourceReferenceID, targetReferenceID, position])
                return false
            }

            const
                portalContainerMap = portalContainerMapRef.current

            if (!portalContainerMap.has(sourceReferenceID)) {
                reportError(callbacksRef, 'move', 'source referenceID not found in cradle', [sourceReferenceID, targetReferenceID, position])
                return false
            }

            if (!portalContainerMap.has(targetReferenceID)) {
                reportWarning(callbacksRef, 'move', 'targetReferenceID not found in cradle. sourceReferenceID being removed', [sourceReferenceID, targetReferenceID, position])
                remove(sourceReferenceID)
                return true
            }

            assertIntersectionsDisconnect()

            // common data

            const 
                cradleActual = cradleActualRef.current,
                { cellsPerBand } = cradleActual,

                portalIDList = portalIDListRef.current,
                cellDataList = cellDataListRef.current,
                cellPortalList = cellPortalListRef.current,

                sourcePos = portalIDList.indexOf(sourceReferenceID),
                targetPos = portalIDList.indexOf(targetReferenceID),
                tailPos = portalIDList.length - cradleActual.forwardCells,
                sourceLocation = 's' + 
                    ((sourcePos < tailPos)
                        ? 'h'
                        : 't'),
                targetLocation = 't' + 
                    ((targetPos < tailPos)
                        ? 'h'
                        : 't'),
                moveSpread = Math.abs(sourcePos - targetPos),

                sourceContainer = portalContainerMap.get(sourceReferenceID),
                targetContainer = portalContainerMap.get(targetReferenceID)

            // avoid unnecessary processing

            if (moveSpread === 1) {
                if (((sourcePos > targetPos) && (position == 'after')) ||  
                    ((targetPos > sourcePos) && (position == 'before'))) {
                    return true // move would have no effect
                }
            }

            // processing control

            const comboLocation = sourceLocation + targetLocation

            // move container according to comboLocation
            if (comboLocation == 'shth') { // all in head

                const
                    headBandList = headBandListRef.current,
                    firstHeadBandOffset = cellsPerBand - headBandList[0].childElementCount,
                    sourceHeadPos = sourcePos, // for consistency with tail processing
                    targetHeadPos = targetPos,
                    sourceBandIndex = Math.ceil((sourceHeadPos + firstHeadBandOffset + 1)/cellsPerBand) - 1,
                    targetBandIndex = Math.ceil((targetHeadPos + firstHeadBandOffset + 1)/cellsPerBand) - 1

                if (position == 'after') {
                    targetContainer.after(sourceContainer)
                } else { // 'before'
                    targetContainer.before(sourceContainer)
                }
                
                if (sourceBandIndex < targetBandIndex) {

                    for (let bandIndex = targetBandIndex; bandIndex > sourceBandIndex; bandIndex--) {
                        headBandList[bandIndex - 1].append(headBandList[bandIndex].firstChild)
                    }

                } else if (sourceBandIndex > targetBandIndex ) {

                    for (let bandIndex = targetBandIndex; bandIndex < sourceBandIndex; bandIndex++) {
                        headBandList[bandIndex + 1].prepend(headBandList[bandIndex].lastChild)
                    }

                } // else changed in current band only

            } else if (comboLocation == 'sttt') { // all in tail

                const
                    tailBandList = tailBandListRef.current,
                    firstTailBandOffset = cellsPerBand - tailBandList[0].childElementCount,
                    sourceTailPos = sourcePos - tailPos,
                    targetTailPos = targetPos - tailPos,
                    sourceBandIndex = Math.ceil((sourceTailPos + firstTailBandOffset + 1)/cellsPerBand) - 1,
                    targetBandIndex = Math.ceil((targetTailPos + firstTailBandOffset + 1)/cellsPerBand) - 1

                if (position == 'after') {
                    targetContainer.after(sourceContainer)
                } else { // 'before'
                    targetContainer.before(sourceContainer)
                }

                if (sourceBandIndex > targetBandIndex) {

                    for (let bandIndex = targetBandIndex; bandIndex < sourceBandIndex; bandIndex++) {
                        tailBandList[bandIndex + 1].prepend(tailBandList[bandIndex].lastChild)
                    }

                } else if (sourceBandIndex < targetBandIndex ) {

                    for (let bandIndex = targetBandIndex; bandIndex > sourceBandIndex; bandIndex--) {
                        tailBandList[bandIndex - 1].append(tailBandList[bandIndex].firstChild)
                    }

                } // else changed in current band only

            } else if (sourceLocation == 'sh') { // sourceLocation -- head; targetLocation == 'tt' -- tail

                const
                    headBandList = headBandListRef.current,
                    firstHeadBandOffset = cellsPerBand - headBandList[0].childElementCount,
                    sourceHeadPos = sourcePos,
                    sourceBandIndex = Math.ceil((sourceHeadPos + firstHeadBandOffset + 1)/cellsPerBand) - 1,

                    tailBandList = tailBandListRef.current,
                    firstTailBandOffset = cellsPerBand - tailBandList[0].childElementCount,
                    targetTailPos = targetPos - tailPos,
                    targetBandIndex = Math.ceil((targetTailPos + firstTailBandOffset + 1)/cellsPerBand) - 1

                if (position == 'after') {
                    targetContainer.after(sourceContainer)
                } else { // 'before'
                    targetContainer.before(sourceContainer)
                }

                // process head band for removal of a container
                for (let bandIndex = sourceBandIndex; bandIndex > 0; bandIndex--) {
                    headBandList[bandIndex].prepend(headBandList[bandIndex - 1].lastChild)
                }

                // remove empty band if necessary
                const workingHeadBand = headBandList[0]
                if (workingHeadBand.childElementCount === 0) {
                    workingHeadBand.remove()
                    headBandList.shift()
                    cradleActual.backwardBands--
                    cradleActual.totalBands--
                }

                // process tail band for addition of a container
                for (let bandIndex = targetBandIndex; bandIndex < tailBandList.length - 1; bandIndex++) {
                    tailBandList[bandIndex + 1].prepend(tailBandList[bandIndex].lastChild)
                }

                // add new band if necessary
                const workingTailBand = tailBandList.at(-1)
                if (workingTailBand.childElementCount > cellsPerBand) {
                    const newBand = createBand(orientationRef.current, layoutRef.current, cellsPerBand,
                        spacingRef.current, bandMutationObserverRef.current)
                    newBand.prepend(workingTailBand.lastChild)
                    tailblockRef.current.append(newBand)
                    tailBandList.push(newBand)
                    cradleActual.forwardBands++
                    cradleActual.totalBands++
                }

                cradleActual.backwardCells--
                cradleActual.forwardCells++

            } else { // sourceLocation == 'st' -- tail ; targetLocation == 'th' -- head
                // move sourceContainer, then expand head and compact tail
                const
                    headBandList = headBandListRef.current,
                    firstHeadBandOffset = cellsPerBand - headBandList[0].childElementCount,
                    targetHeadPos = targetPos,
                    targetBandIndex = Math.ceil((targetHeadPos + firstHeadBandOffset + 1)/cellsPerBand) - 1,

                    tailBandList = tailBandListRef.current,
                    firstTailBandOffset = cellsPerBand - tailBandList[0].childElementCount,
                    sourceTailPos = sourcePos - tailPos,
                    sourceBandIndex = Math.ceil((sourceTailPos + firstTailBandOffset + 1)/cellsPerBand) - 1

                if (position == 'after') {
                    targetContainer.after(sourceContainer)
                } else { // 'before'
                    targetContainer.before(sourceContainer)
                }

                // process tail band for removal of a container
                for (let bandIndex = sourceBandIndex; bandIndex < tailBandList.length - 1; bandIndex++) {
                    tailBandList[bandIndex].append(tailBandList[bandIndex + 1].firstChild)
                }

                // remove empty from tail band if necessary
                const workingTailBand = tailBandList.at(-1)
                if (workingTailBand.childElementCount === 0) {
                    workingTailBand.remove()
                    tailBandList.pop()
                    cradleActual.forwardBands--
                    cradleActual.totalBands--
                }

                // process head band for addition of a container
                for (let bandIndex = targetBandIndex; bandIndex > 0; bandIndex--) {
                    headBandList[bandIndex - 1].append(headBandList[bandIndex].firstChild)
                }

                // add new band if necessary
                const workingHeadBand = headBandList[0]
                if (workingHeadBand.childElementCount > cellsPerBand) {
                    const newBand = createBand(orientationRef.current, layoutRef.current, cellsPerBand,
                        spacingRef.current, bandMutationObserverRef.current)
                    newBand.append(workingHeadBand.firstChild)
                    headblockRef.current.prepend(newBand)
                    headBandList.unshift(newBand)
                    cradleActual.backwardBands++
                    cradleActual.totalBands++
                }

                cradleActual.backwardCells++
                cradleActual.forwardCells--

            }

            // update internal structures
            const insertPos = 
                (position == 'before')
                    ? targetPos
                    : targetPos + 1
                    
            if (sourcePos > targetPos) {

                const 
                    [id] = portalIDList.splice(sourcePos,1),
                    [portal] = cellPortalList.splice(sourcePos,1),
                    [data] = cellDataList.splice(sourcePos,1)
                
                portalIDList.splice(insertPos, 0, id)
                cellPortalList.splice(insertPos, 0, portal)
                cellDataList.splice(insertPos, 0, data)

            } else { // sourcePos < targetPos

                const 
                    [id] = portalIDList.slice(sourcePos, sourcePos + 1),
                    [portal] = cellPortalList.slice(sourcePos, sourcePos + 1),
                    [data] = cellDataList.slice(sourcePos, sourcePos + 1)

                portalIDList.splice(insertPos, 0, id)
                cellPortalList.splice(insertPos, 0, portal)
                cellDataList.splice(insertPos, 0, data)

                portalIDList.splice(sourcePos,1)
                cellPortalList.splice(sourcePos,1)
                cellDataList.splice(sourcePos,1)

            }

            trimCradle()

            // update presentation
            setPortalRenderList([...cellPortalListRef.current])

            return true

        }

        const result = await DOMManipulationQueue.enqueue(async () => {

            let result

            withdrawPlaceholders()

            try {

                result = await doMove(sourceReferenceID, targetReferenceID, position)

                trimAfterCall()

                await followViewport()

            } finally {

                requestIntersectionsConnect()

            }

            if (result) updateCurrentAxisReferenceID()
        
            return result

        }, 'move')

        return result

    }

    // the host's rows; a placeholder is the scroller's own
    const getCradleIDList = () => {

        const placeholderMap = placeholdersRef.current.map

        return portalIDListRef.current.filter((id) => !placeholderMap.has(id))

    }

    // the counts are of the host's rows; the placeholders standing at each end are counted beside them
    const getCradleSpecs = () => {

        const
            cradleActual = cradleActualRef.current,
            report = placeholderReport()

        const specs = {
            cradleActual: {
                scrollerName,
                firstRealReferenceID: report.firstRealReferenceID,
                lastRealReferenceID: report.lastRealReferenceID,
                axisReferenceID: currentAxisReferenceIDRef.current, 
                ...cradleActual,
                forwardCells: cradleActual.forwardCells - report.forwardPlaceholders,
                backwardCells: cradleActual.backwardCells - report.backwardPlaceholders,
                totalCells: cradleActual.totalCells - report.forwardPlaceholders - report.backwardPlaceholders,
                forwardPlaceholders: report.forwardPlaceholders,
                backwardPlaceholders: report.backwardPlaceholders,
                firstPlaceholderReferenceID: report.firstPlaceholderReferenceID,
                lastPlaceholderReferenceID: report.lastPlaceholderReferenceID,
                quiet: report.quiet,
                endState: endStateReport(),
            },
            cradlePotential: {
                runway: runwayBandsRef.current,
                cellDimensions:{...cellDimensionsRef.current},
                spacing:{...spacingRef.current},
                viewportDimensions: {...viewportDimensionsRef.current},
                ...cradlePotentialRef.current
            }
        }

        return specs

    }

    // Resolves false for a reset that returned early; the reason goes to callbacks.error. A fill resolves false
    // when the cradle is empty, since a fill grows the cradle from its rows: nothing is fetched, and the reason
    // goes to callbacks.error too, as the fill cannot go on.
    const fetchCradleCells = async (seedReferenceID?:any) => {

        if (seedReferenceID != null) {

            return await DOMManipulationQueue.enqueue(async () => {
                return await reset(seedReferenceID)
            }, 'fetchCradleCells')

        }

        return await DOMManipulationQueue.enqueue(async () => {

            // the opening ask is the fill in progress: nothing stands to fill from until it is answered, and
            // withdrawing it would leave the cradle empty
            if (openingStands()) return true

            // the measure disconnects the observers when it brings the cradle, so it stands under the reconnect's
            // request with everything after it, the early return included. The call's close stands there too: an end
            // the call asked and nothing was asked at is not left asked
            let closeRefetch = null

            try {

                // the viewport is measured against the ends as they stand, before their memories are cleared: an end
                // the host answered empty at is not a cradle the scroll has outrun, and it stands through this fill's ask
                bringOutrunCradle()

                // an explicit fill asks again at an end the host answered empty at; what stands and what is pending are kept
                closeRefetch = refetchEnds()

                if (!cellPortalListRef.current.length) {

                    reportError(callbacksRef, 'fetchCradleCells',
                        'the cradle is empty, so there is nothing to fill from; seed it with a referenceID')

                    return false

                }

                assertIntersectionsDisconnect()

                await fillCradle()

            } finally {

                closeRefetch?.()

                requestIntersectionsConnect()

            }

            return true

        }, 'fetchCradleCells')

    }

    // a queued operation, so the restore cannot land in the middle of a band shift or a fill
    const restoreScrollPositions = () => {

        const restore = async () => {

            if (!viewportRef.current) return false

            assertIntersectionsDisconnect()

            try {

                writeScrollPosition(scrollLeftRef.current, scrollTopRef.current)

                // what had scrolled inside each cell first, then the host's event, whose listener finds it back
                const
                    cellScrolls = cellScrollsRef.current,
                    dispatchAttachedEvents = operationsRef.current.dispatchAttachedEvents

                if (cellScrolls || dispatchAttachedEvents) {
                    const
                        event = new Event('rs3attached'),
                        placeholderMap = placeholdersRef.current.map
                    portalContainerMapRef.current.forEach((container, id) => {
                        if (placeholderMap.has(id)) return // the scroller's own, not the host's
                        cellScrolls && restoreCellScroll(cellScrolls, container)
                        dispatchAttachedEvents && container.firstChild && container.firstChild.dispatchEvent(event)
                    })
                }

            } finally {

                requestIntersectionsConnect()

            }

            return true

        }

        return DOMManipulationQueue.enqueue(restore, 'restoreScrollPositions')

    }

    // a reserved id is the scroller's own, never a host's, so asking about one is not a fault. A placeholder's id
    // answers true while it stands, and fills out, if given, with what the placeholder stands for
    const has = (referenceID, out?: {isPlaceholder?: boolean, referenceID?: any, direction?: string}) => {
        if (isReservedID(referenceID)) {
            const entry = placeholdersRef.current.map.get(referenceID)
            if (!entry) return false
            if (out && (typeof out == 'object')) {
                out.isPlaceholder = true
                out.referenceID = entry.referenceID
                out.direction = entry.direction
            }
            return true
        }
        if (!isValidID(referenceID )) {
            reportError(callbacksRef, 'has', 'must be a valid referenceID', [referenceID])
            return false
        }
        return portalContainerMapRef.current.has(referenceID)
    }

    const replace = async (referenceID, cellPack = {id:null, component:null, default:true}) => {

        const doReplace = (referenceID, cellPack) => {

            const
                portalIDList = portalIDListRef.current,
                cellPortalList = cellPortalListRef.current,
                cellDataList = cellDataListRef.current,
                portalContainerMap = portalContainerMapRef.current,
                cradlePotential = cradlePotentialRef.current,
                cellDimensions = cellDimensionsRef.current

            if (!isValidID(referenceID )) {
                reportError(callbacksRef, 'replace', 'must be a valid referenceID', [referenceID, cellPack])
                return false
            }

            if (!isValidID(cellPack?.id)) {
                reportError(callbacksRef, 'replace', 'must be a valid cellPack.id', [referenceID, cellPack])
                return false
            }

            if (!React.isValidElement(cellPack.component)) {
                reportError(callbacksRef, 'replace', 'must be a valid cellPack.component', [referenceID, cellPack])
                return false
            }

            if (!portalContainerMap.has(referenceID)) {
                reportWarning(callbacksRef, 'replace', 'referenceID not found', [referenceID, cellPack])
                return false
            }

            if (portalContainerMap.has(cellPack.id)) {
                reportError(callbacksRef, 'replace', 'cellPack.id already in cradle', [referenceID, cellPack])
                return false
            }

            const 
                {cellsPerBand, orientation, layout} = cradlePotential,
                newContainer = createContainer(cellPack.id, cellDimensions, cellsPerBand, orientation, layout),
                oldContainer = portalContainerMap.get(referenceID),
                newPortal = createPortal(cellPack.component, newContainer, cellPack.id),
                newID = cellPack.id

            const arrayIndex = portalIDList.findIndex((value) => referenceID === value)

            portalIDList[arrayIndex] = newID
            cellPortalList[arrayIndex] = newPortal
            cellDataList[arrayIndex] = cellPack
            portalContainerMap.delete(referenceID)
            portalContainerMap.set(newID, newContainer)

            oldContainer.before(newContainer)
            oldContainer.remove()

            setPortalRenderList([...cellPortalList])

            return true

        }

        const result = await DOMManipulationQueue.enqueue(async () => {

            withdrawPlaceholders()

            try {
            
                const result = await doReplace(referenceID, cellPack)

                trimAfterCall()

                await followViewport()

                updateCurrentAxisReferenceID()

                return result

            } finally {

                requestIntersectionsConnect()

            }

        }, 'replace')

        return result

    }

    const dispatchEvent = (referenceID:any, event) => {

        if (!isValidID(referenceID )) {
            reportError(callbacksRef, 'dispatchEvent', 'must be a valid referenceID', [referenceID, event])
            return false
        }

        if (!portalContainerMapRef.current.has(referenceID)) {
            reportWarning(callbacksRef, 'dispatchEvent', 'referenceID not found in cradle', [referenceID, event])
            return false
        }

        let isValidEvent = (event instanceof Event)

        if (isValidEvent) {

            if (event.isTrusted) { // not synthetic
                isValidEvent = false
            }
        }

        if (!isValidEvent) {

            reportError(callbacksRef, 'dispatchEvent', 'event must be a synthetic event', [referenceID, event])
            return false
        }

        const targetContainer = portalContainerMapRef.current.get(referenceID)

        targetContainer.firstChild && targetContainer.firstChild.dispatchEvent(event)

        return true

    }

    const calls = {
        has,
        insert,
        remove,
        move,
        replace,
        getCradleIDList,
        getCradleSpecs,
        fetchCradleCells,
        restoreScrollPositions,
        dispatchEvent,
    }

    return calls

}

export default useCalls