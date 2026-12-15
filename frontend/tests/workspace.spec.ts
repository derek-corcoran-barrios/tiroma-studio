import {test, expect} from '@playwright/test';

test('write and reload a local Markdown draft', async ({page})=>{
  await page.goto('/');
  await expect(page.getByRole('textbox',{name:'Document title'})).toHaveValue('The Bells of Vael');
  await page.getByRole('button',{name:'Markdown',exact:true}).click();
  const field=page.getByRole('textbox',{name:'Markdown manuscript'});
  await expect(field).toContainText('The sea forgot');
  const first=await field.inputValue();
  await field.fill(first+'\n\nThe ferry waited.');
  await expect(page.getByText('Saved locally',{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox',{name:'Markdown manuscript'})).toContainText('The ferry waited.');
  await page.getByRole('button',{name:'Reading mode'}).click();
  await expect(page.getByText('The ferry waited.',{exact:true})).toBeVisible();
});

test('import Markdown, search it, and create a backup', async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Import',exact:true}).click();
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({
    name:'incoming.md', mimeType:'text/markdown',buffer:Buffer.from('# Harbors\n\nThe Unmoored Library.\n\n# Eclipse\n\nTwo moons rose.'),
  });
  await page.getByRole('button',{name:'Import project',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Document title'})).toHaveValue('Harbors');
  await page.getByRole('button',{name:/^Search/}).click();
  await page.getByRole('textbox',{name:'Search terms'}).fill('Unmoored');
  await expect(page.getByRole('dialog').getByRole('button',{name:/Harbors.*Unmoored/})).toBeVisible();
  await page.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Back up now'}).click();
  await expect(page.getByRole('status').getByText('Backup created.',{exact:true})).toBeVisible();
});

test('use the binder on a narrow screen', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.getByRole('textbox',{name:'Document title'})).toBeVisible();
  await page.locator('.universe-menu > summary').click();
  await page.getByRole('button',{name:'The Tidebound Chronicles',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Document title'})).toHaveValue('The Bells of Vael');
  await page.getByRole('button',{name:'Toggle manuscript outline'}).click();
  await page.getByRole('button',{name:'A Debt of Salt',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Document title'})).toHaveValue('A Debt of Salt');
  await page.getByRole('button',{name:'Toggle navigation'}).click();
  await page.getByRole('button',{name:'Timeline',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Timeline'})).toBeVisible();
});

test('import naming rules and save a generated name as a proposal', async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Workbench',exact:true}).click();
  await page.getByRole('button',{name:'Name generator',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Name generator'});
  await dialog.locator('input[type=file]').setInputFiles({
    name:'traditions.R',mimeType:'text/plain',buffer:Buffer.from(
      'name_bank <- list(Glens = list(start = c("Fal","Mez"), end = c("ara","ael")))'
    ),
  });
  await expect(dialog.getByRole('combobox',{name:/^Tradition/})).toHaveValue('Glens');
  await dialog.getByLabel('Count').fill('4');
  await dialog.getByRole('button',{name:'Generate names'}).click();
  const result=dialog.getByRole('listitem').filter({hasText:'Falara'});
  await expect(result).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(4);
  await result.getByRole('button',{name:'Create proposed entry'}).click();
  await expect(page.getByRole('textbox',{name:'Document title'})).toHaveValue('Falara');
  await expect(page.getByText('Proposed idea',{exact:true})).toBeVisible();
});

test('show and edit an imported character description when the notes are empty', async ({page,request})=>{
  const universeResponse=await request.post('/api/universes',{data:{title:'Character import test'}});
  expect(universeResponse.ok()).toBeTruthy();
  const project=await universeResponse.json();
  const base='/api/universes/'+project.id;
  const summary='Keeps the border records and carries a map inherited from her sister.';
  const entryResponse=await request.post(base+'/nodes',{data:{
    title:'Iona',kind:'entry',meta:{category:'Characters',summary,inkspine:{description:summary}},
  }});
  expect(entryResponse.ok()).toBeTruthy();
  const entry=await entryResponse.json();
  await page.addInitScript(key=>localStorage.setItem('tiroma:universe',JSON.stringify(key)),project.id);
  await page.goto('/');
  await page.getByRole('button',{name:'Characters',exact:true}).click();
  await page.getByRole('button',{name:'Iona',exact:true}).dblclick();
  const description=page.getByRole('textbox',{name:'Short description'});
  await expect(description).toHaveValue(summary);
  const updated=summary+' She now works at the east gate.';
  await description.fill(updated);
  const saved=page.waitForResponse(response=>response.url().endsWith('/nodes/'+entry.id)&&response.request().method()==='PATCH');
  await description.blur();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByText('Saved locally',{exact:true})).toBeVisible();

  await page.reload();
  await page.getByRole('button',{name:'Characters',exact:true}).click();
  await page.getByRole('button',{name:'Iona',exact:true}).click();
  await expect(description).toHaveValue(updated);
  const notes=await (await request.get(base+'/nodes/'+entry.id+'/text')).json();
  expect(notes.text).toBe('');
});

test('toggle Night mode from the top bar and restore the previous day theme', async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'light',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');

  const toggle=page.getByRole('button',{name:'Night mode',exact:true});
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
});

test('show imported character names in the editor and Reading mode while preserving tags', async ({page,request})=>{
  const project=await (await request.post('/api/universes',{data:{title:'Character reference test'}})).json();
  const base='/api/universes/'+project.id;
  const person=await request.post(base+'/nodes',{data:{
    title:'Iona',kind:'entry',meta:{category:'Characters',inkspine:{slug:'keeper'},aliases:[]},
  }});
  expect(person.ok()).toBeTruthy();
  const source='At dawn @keeper arrived. Write to hello@keeper.example or ask @other. Literal: `@keeper`. Escaped: \\@keeper.';
  const chapter=await (await request.post(base+'/nodes',{data:{
    title:'The crossing',kind:'chapter',text:source,
  }})).json();
  await page.addInitScript(key=>localStorage.setItem('tiroma:universe',JSON.stringify(key)),project.id);
  await page.goto('/');

  const editor=page.getByRole('textbox',{name:'Rich text manuscript'});
  const mention=editor.locator('[data-entry-reference="@keeper"]');
  await expect(mention).toHaveText('Iona');
  await expect(mention).toHaveCount(1);
  await expect(editor).toContainText('hello@keeper.example');
  await expect(editor.locator('code')).toHaveText('@keeper');

  const reading=page.getByRole('button',{name:'Reading mode'});
  await reading.click();
  await expect(page.locator('.paper .readable')).toContainText('At dawn Iona arrived.');
  await expect(page.locator('.paper .readable')).toContainText('Escaped: @keeper.');
  await reading.click();
  await expect(mention).toHaveText('Iona');

  await editor.press('End');
  await page.keyboard.insertText(' The ferry was waiting.');
  await expect.poll(async ()=>{
    const response=await request.get(base+'/nodes/'+chapter.id+'/text');
    return (await response.json()).text;
  }).toContain('The ferry was waiting.');
  const saved=await (await request.get(base+'/nodes/'+chapter.id+'/text')).json();
  expect(saved.text).toContain('At dawn @keeper arrived.');

  await page.getByRole('button',{name:'Markdown',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Markdown manuscript'})).toHaveValue(saved.text);
});
