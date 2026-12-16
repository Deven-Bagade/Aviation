import { useEffect, useState, useSyncExternalStore } from "react";
import { Telemetry } from "../types";
import { fleetManager, UavSnapshot } from "./fleetManager";

fleetManager.start();

export function useFleetSnapshots(): UavSnapshot[] {
  return useSyncExternalStore(
    (cb) => fleetManager.subscribe(cb),
    () => fleetManager.getSnapshots()
  );
}

const STREAM_INTERVAL_MS = 200;

/** Live telemetry (5 Hz) + rolling history for one airframe. */
export function useUavStream(id: string): { telemetry: Telemetry; history: Telemetry[] } {
  const engine = fleetManager.getEngine(id);
  const [state, setState] = useState<{ telemetry: Telemetry; history: Telemetry[] }>(() => ({
    telemetry: engine?.getTelemetry() ?? fleetManager.getEngine("UAV-01")!.getTelemetry(),
    history: []
  }));

  useEffect(() => {
    let last = 0;
    return fleetManager.subscribeStream(id, (t, history) => {
      if (t.timestamp - last < STREAM_INTERVAL_MS) return;
      last = t.timestamp;
      setState({ telemetry: t, history: history.slice() });
    });
  }, [id]);

  return state;
}
