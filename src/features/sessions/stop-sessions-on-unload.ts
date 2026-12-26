/**
 * Ends every session when the plugin unloads. Both calls happen before this returns, and the
 * kill of each driver is not behind an await. The ends finish by themselves afterwards.
 */
export function stopSessionsOnUnload(
	registry: { disposeAll(): Promise<void> } | null,
	manager: { stopAll(): Promise<void> } | null,
): void {
	void registry?.disposeAll();
	// Idle sessions have no running block to stop, so the manager ends them all.
	void manager?.stopAll().catch(() => undefined);
}
