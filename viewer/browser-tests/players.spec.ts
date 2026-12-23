import type { PlayersDoc } from '../src/players.ts';
import { expect, test, text } from './game.ts';

test('players: add, rename, the question at a close name, and P picks the next one', async ({ game }) => {
  game.addRace({ id: 'street' });
  await game.open({ x: 420, y: 15 });
  const driver = game.page.locator('.race-prompt-driver');
  await driver.click();
  const dialog = game.page.locator('.players-dialog');
  await expect(dialog).toBeVisible();
  const add = async (name: string) => {
    await dialog.getByPlaceholder(text('races.players.newName')).fill(name);
    await dialog.getByPlaceholder(text('races.players.newName')).press('Enter');
  };
  await add('Alexandra');
  await expect(dialog.locator('.players-row')).toHaveCount(2);
  await add('Alexandre');
  const question = game.page.locator('.confirm-dialog');
  await expect(question).toContainText(text('races.players.didYouMean', { name: 'Alexandra' }));
  await question.getByRole('button', { name: text('races.players.driveAs', { name: 'Alexandra' }) }).click();
  await expect(dialog.locator('.players-row'), 'no third player').toHaveCount(2);
  await dialog.getByRole('button', { name: text('races.players.renameTip', { name: 'Alexandra' }) }).click();
  await dialog.locator('.players-name').first().fill('Sam');
  await game.press('Enter');
  await expect(dialog).toContainText('Sam');
  await game.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(driver).toContainText('Sam');
  await game.press('KeyP');
  await expect(driver).toContainText(text('races.players.firstName'));
  await game.press('KeyP');
  await expect(driver).toContainText('Sam');
  await expect.poll(() => {
    const doc = game.saved<PlayersDoc>('players')[0];
    return doc?.players.find((p) => p.id === doc.current)?.name;
  }, { message: 'the driver in the user folder' }).toBe('Sam');
  await game.reload();
  await expect(driver, 'the driver is remembered').toContainText('Sam');
});
