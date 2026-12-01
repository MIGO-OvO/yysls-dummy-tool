import { endAt, seconds } from './timing'
import type { Controls, IssueMarker, Step } from './types'

export function normalizeControls(
  saved: Partial<Controls> | undefined,
  boot: Controls,
): Controls {
  return {
    record: saved?.record ?? boot.record,
    stop: saved?.stop ?? boot.stop,
    test_start: saved?.test_start ?? boot.test_start,
    test_stop: saved?.test_stop ?? boot.test_stop,
    test_mark: saved?.test_mark ?? boot.test_mark,
  }
}

export interface MarkerResolution {
  stepIndex: number
  step?: Step
  prevStep?: Step
  inGap: boolean
  gapIndex?: number
}

export function resolveMarkerTarget(marker: IssueMarker, nodes: Step[]): MarkerResolution {
  const editable = nodes.slice(1, -1)
  if (editable.length === 0) {
    return { stepIndex: 0, inGap: false }
  }

  let editableIdx = marker.step_id
    ? editable.findIndex(s => s.id === marker.step_id)
    : -1

  if (editableIdx === -1 && marker.step_id !== null && marker.step_index > 0) {
    // Fallback by timestamp if the original step was replaced or deleted
    let found = -1
    for (let i = editable.length - 1; i >= 0; i--) {
      if (marker.at_us >= editable[i].start_us && marker.at_us <= endAt(editable[i])) {
        found = i
        break
      }
    }
    if (found === -1) {
      for (let i = editable.length - 1; i >= 0; i--) {
        if (marker.at_us >= editable[i].start_us) {
          found = i
          break
        }
      }
    }
    editableIdx = found
  } else if (editableIdx === -1 && !marker.step_id && marker.step_index === 0) {
    // Pre-start marker before the first step
    return {
      stepIndex: 0,
      step: undefined,
      prevStep: undefined,
      inGap: true,
      gapIndex: 0,
    }
  }

  if (editableIdx === -1) {
    return {
      stepIndex: 0,
      inGap: editable.length > 0,
      gapIndex: 0,
    }
  }

  const step = editable[editableIdx]
  const prevStep = editableIdx > 0 ? editable[editableIdx - 1] : undefined
  const inGap = marker.at_us > endAt(step)
  const nodeIndex = editableIdx + 1
  return {
    stepIndex: editableIdx + 1,
    step,
    prevStep,
    inGap,
    gapIndex: inGap && nodeIndex < nodes.length - 1 ? nodeIndex : undefined,
  }
}

export function formatMarkerOffset(marker: IssueMarker): string {
  if (marker.step_index === 0 || marker.step_start_us == null || marker.step_end_us == null) {
    return '起手前'
  }
  if (marker.at_us <= marker.step_end_us) {
    return `步骤内 +${seconds(Math.max(0, marker.at_us - marker.step_start_us))} s`
  }
  return `结束后 +${seconds(marker.at_us - marker.step_end_us)} s`
}
