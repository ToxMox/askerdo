export const choice = {
  requestId: 'sample-operation', name: 'Sample size', ask: 'Which sample should we use?',
  blocking: true, because: 'The next test needs a sample.', pick: 'a',
  options: [{ type: 'a', option: 'Small', then: 'Faster' }, { type: 'b', option: 'Large', then: 'More coverage' }],
};

export const event = {
  board: 'lab', environmentId: 'local', projectId: 'project', threadId: '0a1b2c3d-1111-4222-8333-444455556666', cwd: process.cwd(),
  role: 'root', provider: 'claude', instance: 'claude1', providerThreadId: 'leg1', nativeId: 'native1',
};
export const change = { ...event, provider: 'codex', instance: 'codex1', providerThreadId: 'leg2', nativeId: 'native2' };
