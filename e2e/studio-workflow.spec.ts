import { type APIRequestContext, expect } from '@playwright/test';
import { API_URL, sampleAudio, test } from './fixtures';

async function project(request: APIRequestContext, name: string, script = '', client_label = '') {
  const response = await request.post(`${API_URL}/studio/v1/projects`, {
    data: { name, script, client_label },
  });
  await expect(response).toBeOK();
  return (await response.json()).id;
}

test('find a project by client, sort it, and recover from an empty search', async ({
  page,
  request,
}) => {
  const client = `Field Notes ${Date.now()}`;
  await project(request, 'Autumn', '', client);
  await project(request, 'Winter', '', client);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/studio/projects');
  const search = page.getByRole('textbox', { name: 'Search projects' });
  await search.fill(`  ${client}  `);
  const cards = page.locator('.studio-project-card');
  await expect(cards).toHaveCount(2);
  await page.getByLabel('Sort projects').selectOption('name');
  await expect(cards.first()).toContainText('Autumn');
  await search.fill('No match for these words');
  await expect(page.getByText('No matching projects')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(cards.first()).toBeVisible();
});

test('discover project tools and return to the script with keyboard focus', async ({
  page,
  request,
  voice,
}) => {
  const id = await project(request, 'Editorial notes', 'First paragraph.\n\nSecond paragraph.');
  await page.goto(`/studio/projects/${id}/edit`);
  const text = page.getByRole('textbox', { name: 'Passage 2 text' });
  await text.fill('Second paragraph revised.');
  await text.press('Control+k');
  const tools = page.getByRole('dialog', { name: 'Project tools' });
  const search = tools.getByRole('textbox', { name: 'Search project tools' });
  await expect(search).toBeFocused();
  await search.fill('nonsense');
  await expect(tools.getByRole('status')).toHaveText(/No matching tools/);
  await search.press('Escape');
  await expect(text).toBeFocused();
  const trigger = page.getByRole('button', { name: 'Project tools' });
  await trigger.click();
  await expect(search).toHaveValue('');
  await search.fill('captions');
  await search.press('Enter');
  await expect(page.getByRole('dialog', { name: /Captions & video timing/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await tools.getByRole('button', { name: /Pronunciation/ }).click();
  await expect(page.getByRole('dialog', { name: 'Pronunciation dictionary' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(text).toHaveValue('Second paragraph revised.');
  await page.getByRole('button', { name: 'Choose a voice' }).last().click();
  const picker = page.getByLabel('Passage voice');
  await expect(picker).toBeFocused();
  await expect(picker).toContainText(voice.name);
  await trigger.click();
  await tools.getByRole('button', { name: /Deliver/ }).click();
  await expect(page.getByRole('dialog', { name: 'Deliver' })).toBeVisible();
});

test('move from an unfinished mix to a passage, then save a review checkpoint on a phone', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const id = await project(request, 'Coastline', 'Opening.\n\nClosing.');
  await page.goto(`/studio/projects/${id}/mix`);
  await page.getByRole('button', { name: 'Choose takes in Edit' }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole('button', { name: 'Voice & takes' }).click();
  await expect(page.getByRole('dialog', { name: 'Voice & takes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Project tools' }).click();
  await page.getByRole('button', { name: /Project outline/ }).click();
  await page
    .getByRole('dialog', { name: 'Project outline' })
    .getByRole('button', { name: /Closing/ })
    .click();
  await expect(page.getByRole('textbox', { name: 'Passage 2 text' })).toBeFocused();
  const workspace = page.getByRole('navigation', { name: 'Project workspace' });
  await workspace.getByRole('link', { name: /Review/ }).click();
  await expect(page.getByRole('button', { name: 'Voice & takes' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create checkpoint' }).click();
  const checkpoint = page.getByRole('dialog', { name: 'Create a checkpoint' });
  await checkpoint.getByLabel('Checkpoint name').fill('Client cut');
  await checkpoint.getByRole('button', { name: 'Create checkpoint' }).click();
  await expect(checkpoint).toBeHidden();
  await expect(page.getByLabel('Review checkpoint', { exact: true })).toHaveValue(/.+/);
  await expect(
    page
      .getByRole('region', { name: 'Local revision review' })
      .getByText('Closing.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Deliver', exact: true }).click();
  await expect(page.getByLabel('Source checkpoint')).toHaveValue(/.+/);
});

test('open the arrangement after starting with audio', async ({ page, request }) => {
  const id = await project(request, 'Audio draft');
  await page.goto(`/studio/projects/${id}/edit`);
  const file = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import audio', exact: true }).click();
  await (await file).setFiles({ name: 'Music.wav', mimeType: 'audio/wav', buffer: sampleAudio() });
  await page.getByRole('button', { name: 'Open mix' }).click();
  await expect(
    page.getByRole('region', { name: 'Timeline', exact: true }).getByText('1 clip · 48 kHz stereo'),
  ).toBeVisible();
});
