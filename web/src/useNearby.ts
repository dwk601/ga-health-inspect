import { useCallback, useEffect, useRef, useState } from 'react'
import { geolocationFailureMessage, type LocationFix } from './geolocation'

export type Origin = LocationFix & { sequence: number }
type State = { locating: boolean; origin: Origin | null; error: string }
const idle: State = { locating: false, origin: null, error: '' }

function unsupportedReason() {
  if (!window.isSecureContext) return 'Location requires a secure connection. Open this site over HTTPS or browse all Georgia.'
  return navigator.geolocation ? '' : 'This browser does not support location. Browse all Georgia instead.'
}

export function useNearby() {
  const [state, setState] = useState(idle)
  const sequence = useRef(0)

  const exit = useCallback(() => { sequence.current++; setState(idle) }, [])

  const locate = useCallback(() => {
    const current = ++sequence.current
    const unsupported = unsupportedReason()
    if (unsupported) { setState({ ...idle, error: unsupported }); return }
    setState({ ...idle, locating: true })
    navigator.geolocation.getCurrentPosition(position => {
      if (sequence.current !== current) return
      const { longitude, latitude, accuracy } = position.coords
      setState({ ...idle, origin: { coordinates: [longitude, latitude], accuracy, timestamp: Date.now(), sequence: current } })
    }, failure => {
      if (sequence.current === current) setState({ ...idle, error: geolocationFailureMessage(failure.code) })
    }, { maximumAge: 0, timeout: 10000, enableHighAccuracy: false })
  }, [])

  // Going back or forward leaves the page that asked for the location.
  useEffect(() => {
    const cancelPending = () => {
      sequence.current++
      setState(current => current.locating ? idle : current)
    }
    addEventListener('popstate', cancelPending)
    return () => { removeEventListener('popstate', cancelPending); sequence.current++ }
  }, [])

  return { ...state, locate, exit }
}
