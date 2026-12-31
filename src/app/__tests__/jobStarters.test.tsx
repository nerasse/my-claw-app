import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { JobStarters } from '../JobStarters';
import { scheduleInvalid } from '../../core/cron';

test('a starter needs a subject and an explicit choice, and only fills a draft', () => {
  const use = jest.fn();
  let ui!: Renderer.ReactTestRenderer;
  act(() => { ui = Renderer.create(<JobStarters onUse={use} />); });
  const button = (label: string) => ui.root.findByProps({ accessibilityLabel: label });
  const press = (label: string) => act(() => button(label).props.onPress());
  press('Job examples');
  press('Job openings');
  expect(button('Fill in draft').props.disabled).toBe(true);
  act(() => button('What to track').props.onChangeText('  Lyon, remote  '));
  press('Weekly');
  expect(use).not.toHaveBeenCalled();
  press('Fill in draft');
  expect(use).toHaveBeenCalledWith({
    name: 'Job openings · Lyon, remote',
    schedule: 'every 7d',
    prompt: expect.stringContaining('Lyon, remote'),
  });
  expect(scheduleInvalid(use.mock.calls[0][0].schedule)).toBe(false);
  press('Price watch');
  expect(button('What to track').props.value).toBe('');
  expect(button('Fill in draft').props.disabled).toBe(true);
  expect(button('Daily').props.accessibilityState.selected).toBe(true);
  act(() => ui.unmount());
});
