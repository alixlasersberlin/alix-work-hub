export async function signatureSendAllowed(client: { rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<boolean> {
  const { data, error } = await client.rpc('sig_can_send');
  return !error && data === true;
}

/** An unassigned step is never approval authority, even for an administrator. */
export function assignedApprovalStep(state: { status: unknown; current_approver: unknown; current_step: unknown }, userId: string): boolean {
  return state.status === 'pending' && typeof state.current_approver === 'string'
    && state.current_approver === userId && Number.isInteger(state.current_step) && Number(state.current_step) >= 0;
}