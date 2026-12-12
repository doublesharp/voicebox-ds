import { expect } from '@playwright/test';
import { API_URL, test } from './fixtures';

test('trim a pronunciation from a cloned voice and reopen the saved guide', async ({
  page,
  request,
  recordedVoice,
}) => {
  const script = 'Niamh is waiting for the ferry.';
  const projects = `${API_URL}/studio/v1/projects`;
  const create = await request.post(projects, { data: { name: 'The ferry home', script } });
  await expect(create).toBeOK();
  const project = await create.json();
  const url = `${projects}/${project.id}`;
  await expect(
    await request.post(`${url}/commands`, {
      data: {
        type: 'assign_voice',
        operation_id: 'assign',
        expected_revision: project.revision,
        payload: { profile_id: recordedVoice.id, passage_ids: [project.document.passages[0].id] },
      },
    }),
  ).toBeOK();
  await page.goto(`/studio/projects/${project.id}/edit`);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Pronunciation dictionary' });
  await button('Pronunciation').click();
  await button('Learn from voice').click();
  await button('Niamh').click();
  await expect(dialog.getByLabel('Written in the script')).toHaveValue('Niamh');
  await page.keyboard.press('Escape');
  await expect(button('Learn from voice')).toBeFocused();

  // Only the optional local recognizer is simulated. The WAV and project use the local API.
  await page.route(`${url}/pronunciation-words`, (route) =>
    route.fulfill({
      json: {
        words: [
          { word: 'Hello', start: 0, end: 0.65 },
          { word: 'Neve.', start: 0.7, end: 1.1 },
          { word: 'today.', start: 1.3, end: 1.9 },
        ],
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Learn from voice').click();
  await button('Niamh').click();
  await button('Find with Whisper').click();
  await expect(dialog.getByText(/Whisper word times/)).toBeVisible();
  await expect(button('Niamh')).toHaveAttribute('aria-pressed', 'true');
  const start = dialog.getByRole('slider', { name: 'Clip start' });
  await expect(start).toHaveValue('0.7');
  await button('Use sample timing').click();
  await expect(start).not.toHaveValue('0.7');
  await button('Use Whisper timing').click();
  await expect(dialog.getByLabel('Written in the script')).toHaveValue('Niamh');
  await start.press('ArrowRight');
  await expect(start).toHaveValue('0.71');
  await expect(dialog.getByText('0.39 s', { exact: true })).toBeVisible();
  await button('Play clip').click();
  await expect
    .poll(() =>
      dialog
        .getByLabel('Selected pronunciation', { exact: true })
        .evaluate((audio: HTMLAudioElement) => audio.currentTime),
    )
    .toBeGreaterThan(0);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await button('Use voice clip').click();
  await expect(button('Learn from voice')).toBeFocused();
  await button('Save dictionary').click();
  await expect(dialog.getByText(/Dictionary saved/)).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await button('Pronunciation').click();
  await expect(dialog.getByText('0.39 s', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Rule 1 scope')).toHaveValue(recordedVoice.id);
  const saved = await (await request.get(url)).json();
  expect(saved.document.passages[0]).toMatchObject({ text: script, selected_take_id: null });
  expect(saved.document.pronunciation_rules).toEqual([
    expect.objectContaining({
      source: 'Niamh',
      replacement: '',
      profile_id: recordedVoice.id,
      recording_asset_id: expect.any(String),
    }),
  ]);
  await button('Learn from voice').click();
  await button('Niamh').click();
  await expect(button('Replace pronunciation')).toBeVisible();
  await button('Cancel').click();
  await expect(dialog.getByText('0.39 s', { exact: true })).toBeVisible();
});
