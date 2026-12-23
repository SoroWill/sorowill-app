import { describe, expect, it, vi } from 'vitest';

import {
  InvalidTransitionError,
  createStateMachine,
  type StateMachineDefinition,
} from './appStateMachine';

type State = 'idle' | 'connecting' | 'connected' | 'error';
type Event = 'CONNECT' | 'SUCCESS' | 'FAIL' | 'RESET';

const definition: StateMachineDefinition<State, Event> = {
  initial: 'idle',
  states: {
    idle: { on: { CONNECT: { event: 'CONNECT', to: 'connecting' } } },
    connecting: {
      on: {
        SUCCESS: { event: 'SUCCESS', to: 'connected' },
        FAIL: { event: 'FAIL', to: 'error' },
      },
    },
    connected: { terminal: true },
    error: { on: { RESET: { event: 'RESET', to: 'idle' } } },
  },
};

describe('StateMachine', () => {
  it('starts in the initial state', () => {
    const machine = createStateMachine(definition);
    expect(machine.state).toBe('idle');
    expect(machine.isTerminal()).toBe(false);
  });

  it('follows a valid transition path', () => {
    const machine = createStateMachine(definition);
    expect(machine.send('CONNECT')).toEqual({
      changed: true,
      from: 'idle',
      to: 'connecting',
      event: 'CONNECT',
    });
    expect(machine.send('SUCCESS').to).toBe('connected');
    expect(machine.state).toBe('connected');
    expect(machine.isTerminal()).toBe(true);
  });

  it('ignores events with no transition and leaves state unchanged', () => {
    const machine = createStateMachine(definition);
    const result = machine.send('SUCCESS');
    expect(result.changed).toBe(false);
    expect(machine.state).toBe('idle');
  });

  it('does not transition out of a terminal state', () => {
    const machine = createStateMachine(definition);
    machine.send('CONNECT');
    machine.send('SUCCESS');
    expect(machine.can('RESET')).toBe(false);
    expect(machine.send('RESET').changed).toBe(false);
    expect(machine.state).toBe('connected');
  });

  it('throws InvalidTransitionError from transition()', () => {
    const machine = createStateMachine(definition);
    expect(() => machine.transition('FAIL')).toThrow(InvalidTransitionError);
  });

  it('respects guards and falls through to the next matching transition', () => {
    const guarded = createStateMachine<State, Event>(
      {
        initial: 'idle',
        states: {
          idle: {
            on: {
              CONNECT: [
                { event: 'CONNECT', to: 'error', guard: () => false },
                { event: 'CONNECT', to: 'connecting', guard: () => true },
              ],
            },
          },
          connecting: {},
          connected: {},
          error: {},
        },
      },
    );
    expect(guarded.send('CONNECT').to).toBe('connecting');
  });

  it('runs actions and notifies subscribers on change', () => {
    const action = vi.fn();
    const listener = vi.fn();
    const machine = createStateMachine<State, Event>(
      {
        initial: 'idle',
        states: {
          idle: { on: { CONNECT: { event: 'CONNECT', to: 'connecting', action } } },
          connecting: {},
          connected: {},
          error: {},
        },
      },
      { wallet: 'freighter' },
    );
    const unsubscribe = machine.subscribe(listener);

    machine.send('CONNECT', { source: 'button' });
    expect(action).toHaveBeenCalledWith({ wallet: 'freighter' }, { source: 'button' });
    expect(listener).toHaveBeenCalledWith('connecting', 'idle', 'CONNECT');

    unsubscribe();
    machine.send('FAIL');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('resets to the initial state', () => {
    const machine = createStateMachine(definition);
    machine.send('CONNECT');
    machine.reset();
    expect(machine.state).toBe('idle');
  });

  it('rejects an undefined initial state', () => {
    expect(() =>
      createStateMachine<State, Event>({
        initial: 'idle',
        states: { connecting: {}, connected: {}, error: {} } as never,
      }),
    ).toThrow();
  });
});
