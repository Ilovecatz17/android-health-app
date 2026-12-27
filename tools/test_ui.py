#!/usr/bin/env python3
"""Drives the bundled UI in Chromium against a fake Health Connect (tools/mock.js).
Needs: pip install playwright && playwright install chromium. Screenshots go to build/shots."""
import asyncio, json, pathlib, sys
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / 'app/src/main/assets/index.html').as_uri()
MOCK = 'window.__themes=' + (ROOT / 'tools/themes.json').read_text() + ';' + (ROOT / 'tools/mock.js').read_text()
SHOTS = ROOT / 'build/shots'; SHOTS.mkdir(parents=True, exist_ok=True)
fails = []
def check(name, ok, extra=''):
    print(('ok   ' if ok else 'FAIL ') + name, '' if ok else extra)
    if not ok: fails.append(name)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        async def page(mock='mode=full', dark=False, width=412, locale='en-US', tz='America/Detroit', hash=''):
            c = await b.new_context(viewport={'width': width, 'height': 892}, device_scale_factor=2, has_touch=True, is_mobile=True,
                                    color_scheme='dark' if dark else 'light', locale=locale, timezone_id=tz)
            pg = await c.new_page(); pg.errs = []
            pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            pg.on('console', lambda m: pg.errs.append(m.text) if m.type == 'error' else None)
            await pg.add_init_script(f'window.__mock={mock!r};' + MOCK)
            await pg.goto(URL + hash); await pg.wait_for_timeout(900)
            return pg
        async def shot(pg, n, full=False):
            if full: await pg.add_style_tag(content='#tabs,header{position:static!important}.fab{display:none!important}') if False else None
            await pg.screenshot(path=SHOTS / f'{n}.png', full_page=full)
        overflow = lambda pg: pg.evaluate('document.documentElement.scrollWidth - innerWidth')
        tab = lambda pg, t: pg.click(f'[data-tab={t}]')
        text = lambda pg, s='main': pg.inner_text(s)
        bad = lambda t: [x for x in ['NaN', 'undefined', 'Infinity', 'null', '[object'] if x in t]

        pg = await page(); await shot(pg, 'today'); await shot(pg, 'today-full', True)
        t = await text(pg)
        check('today: flags resting HR and HRV', 'Resting heart rate' in t and 'moved together' in t, t[:400]); check('today clean', not bad(t + await pg.inner_html('main')) and await overflow(pg) <= 0, bad(await pg.inner_html('main')))
        check('shape spokes', await pg.locator('.shape button').count() >= 7)
        check('no movement echo', await pg.locator('.shape [data-id=distance]').count() == 0)
        await tab(pg, 'explore'); await pg.wait_for_timeout(350); await shot(pg, 'explore'); check('explore clean', not bad(await text(pg)) and ' lb' in await text(pg) or 'lb' in await text(pg))
        for mid in ['steps','distance','energy','workout','sleep','resting','hrv','heart','bp','resp','weight','height','spo2','water']:
            await pg.click(f'main [data-show=metric][data-id={mid}]'); await pg.wait_for_timeout(60)
            for r in ['D','W','M','H','Y']:
                tb = pg.locator(f'[data-range={r}]')
                if not await tb.count(): continue
                await tb.click(); await pg.wait_for_timeout(110)
                body = await text(pg)
                check(f'{mid}/{r} clean', not bad(body) and 'NaN' not in await pg.inner_html('#chart') and await overflow(pg) <= 0, body[:200])
                if (mid, r) in [('sleep','W'),('sleep','D'),('steps','W'),('resting','M'),('heart','W'),('bp','M'),('weight','H')]: await pg.wait_for_timeout(300); await shot(pg, f'{mid}-{r}')
            await pg.evaluate('App.back()')
        check('back returns to All data', 'All data' in await text(pg, 'h1'))
        await pg.click('main [data-id=workout]'); await pg.click('[data-range=M]'); await pg.wait_for_timeout(80)
        check('titles escaped', '<b>Push</b> & "pull"' in await text(pg)); await pg.evaluate('App.back()')
        # timeline
        await pg.click('main [data-id=steps]'); await pg.wait_for_timeout(400)
        before = await text(pg, '#hero'); box = await pg.locator('#scroller').bounding_box()
        check('starts at latest', await pg.locator('[data-page="1"]').is_disabled() and await pg.locator('.latest').is_hidden())
        await pg.mouse.click(box['x'] + 80, box['y'] + 120); sel = await text(pg, '#hero'); check('tap selects a day', sel != before and 'Hour by hour' in sel, sel); await pg.wait_for_timeout(500); await shot(pg, 'selected')
        await pg.mouse.click(box['x'] + 80, box['y'] + 120); check('tap again clears', await text(pg, '#hero') == before)
        await pg.click('[data-page="-1"]'); await pg.wait_for_timeout(1200); prev = await text(pg, '#hero'); check('earlier moves', prev != before and await pg.locator('.latest').is_visible(), prev)
        await pg.evaluate("document.querySelector('#scroller').scrollLeft -= 400"); await pg.wait_for_timeout(700); check('swiping updates dates', await text(pg, '#hero') != prev)
        await pg.click('.latest'); await pg.wait_for_timeout(1500); check('latest returns', await text(pg, '#hero') == before)
        await pg.mouse.click(box['x'] + 80, box['y'] + 120); await pg.click('[data-do=open-day]'); await pg.wait_for_timeout(120); check('drills into the day', 'Total' in await text(pg, '#hero')); d1 = await text(pg, '#hero')
        await pg.click('[data-page="-1"]'); await pg.wait_for_timeout(120); check('previous day', await text(pg, '#hero') != d1); await pg.evaluate('App.back()')
        # adding
        await pg.click('.fab'); await pg.wait_for_timeout(400); await shot(pg, 'add'); await pg.click('#sheet [data-id=weight]')
        await pg.fill('[name=v]', 'abc'); await pg.click('#sheet .btn'); check('rejects text', 'number' in await text(pg, '.err'))
        await pg.fill('[name=v]', '9000'); await pg.click('#sheet .btn'); check('rejects out of range', 'between' in await text(pg, '.err'))
        await pg.fill('[name=v]', '176.4'); await pg.click('#sheet .btn'); await pg.wait_for_timeout(200)
        ins = await pg.evaluate("__log.filter(x=>x[0]=='insert').pop()"); check('lb stored as kg', abs(ins[2]['v'] - 80.0137) < .01, ins)
        async def add(mid, **f):
            await pg.click('.fab'); await pg.click(f'#sheet [data-id={mid}]')
            for k, v in f.items(): await pg.fill(f'[name={k}]', v)
            await pg.click('#sheet .btn'); await pg.wait_for_timeout(200)
        await add('bp', v='70', v2='120'); check('swapped BP caught', 'higher' in await text(pg, '.err')); await pg.evaluate('App.back()')
        await add('bp', v='121', v2='78'); await add('workout', min='45')
        await pg.click('main [data-id=bp]'); await pg.wait_for_timeout(80); n = await pg.locator('[data-do=delete]').count()
        await pg.locator('[data-do=delete]').first.click(); check('first tap only arms', await pg.locator('[data-do=delete]').count() == n); await pg.locator('[data-do=delete]').first.click(); await pg.wait_for_timeout(200)
        check('second tap deletes', await pg.locator('[data-do=delete]').count() == n - 1); await pg.evaluate('App.back()')
        # water, tags
        await tab(pg, 'home'); await pg.locator('[data-do=pour]').nth(0).click(); await pg.wait_for_timeout(120); check('one-tap water', '8' in await text(pg, '#watercard .num'), await text(pg, '#watercard'))
        await pg.click('[data-do=undo]'); await pg.wait_for_timeout(150); check('water undo', (await text(pg, '#watercard .num b')) == '0', await text(pg, '#watercard'))
        await pg.click('[data-do=tag][data-id=Sore]'); check('tag on', await pg.get_attribute('[data-id=Sore]', 'aria-pressed') == 'true')
        await pg.click('[data-do=new-tag]'); await pg.fill('[name=tag]', '<i>Leg "day"</i>'); await pg.click('#sheet .btn')
        st = json.loads(await pg.evaluate('__state')); check('tags saved, custom escaped', len(list(st['tags'].values())[0]) == 2 and '<i>Leg "day"</i>' in await text(pg, '#tagcard'), st)
        await shot(pg, 'today-lower', True); await pg.click('[data-do=tag][data-id=Sore]'); check('tag off', await pg.get_attribute('[data-id=Sore]', 'aria-pressed') == 'false')
        # experiments
        await tab(pg, 'insights'); await pg.click('[data-do=new-exp]'); await pg.click('#sheet .btn'); check('experiment needs a name', 'change' in await text(pg, '.err'))
        await pg.fill('[name=name]', 'No caffeine after 2 PM'); start = await pg.evaluate("(()=>{const d=new Date();d.setDate(d.getDate()-9);return d.toLocaleDateString('en-CA')})()"); await pg.fill('[name=start]', start); await pg.wait_for_timeout(300); await shot(pg, 'exp-sheet'); await pg.click('#sheet .btn')
        t = await text(pg); check('experiment running', 'Day 10 of 14' in t and 'So far' in t and not bad(t), t[:600]); await shot(pg, 'insights', True)
        await pg.click('[data-do=end-exp]'); check('experiment deleted', 'Day 10 of 14' not in await text(pg)); await pg.click('[data-do=undo]'); check('experiment undo', 'Day 10 of 14' in await text(pg))
        # settings, export
        await pg.click('[data-show=settings]'); await pg.wait_for_timeout(350); await shot(pg, 'settings'); await pg.click('[data-do=export]'); await pg.wait_for_timeout(500)
        ex = await pg.evaluate('__exports[0]'); rows = ex[1].strip().split('\r\n'); check('csv with tags', len(rows) > 2500 and any(',Tag,' in r for r in rows), rows[:3])
        await pg.click('[data-units=metric]'); await pg.evaluate('App.back()'); await tab(pg, 'explore'); check('metric units stick', 'kg' in await text(pg))
        check('back: tab, then exit', await pg.evaluate('App.back()') is True and await pg.evaluate('App.back()') is False); check('no script errors', not pg.errs, pg.errs)

        # insight maths
        z = await pg.evaluate("[Insights.separation([1,2,3,4,5],[6,7,8,9,10]), Insights.separation([1,2,3],[1,2,3]), Insights.separation([5,5,5],[5,5,5])]")
        check('rank test matches known value', abs(z[0] + 2.611) < .01 and abs(z[1]) < 1e-9 and z[2] == 0, z)
        fp = await pg.evaluate("(()=>{let s=9;const r=()=>(s=s*16807%2147483647)/2147483647;let n=0;for(let i=0;i<4000;i++){const a=[],b=[];for(let j=0;j<20;j++)a.push(r()),b.push(r());n+=Insights.connections([{a,b,min:10}]).length}return n/4000})()")
        check('false alarm rate under 1%', fp < .01, fp)
        c = await pg.evaluate("(()=>{const p=Insights.blob(Array(10).fill(0),190,190,100,13);const e=document.createElementNS('http://www.w3.org/2000/svg','path');e.setAttribute('d',p);const L=e.getTotalLength();let m=0;for(let i=0;i<200;i++){const q=e.getPointAtLength(L*i/200);m=Math.max(m,Math.abs(Math.hypot(q.x-190,q.y-190)-100))}return m})()")
        check('usual day draws a circle', c < .5, c)
        pg = await page('tags=1'); await tab(pg, 'insights'); await pg.wait_for_timeout(350); t = await text(pg); check('finds the planted tag effect', 'Heart rate variability is lower the morning after “Late caffeine”' in t, t[:1500]); await shot(pg, 'insights-tags', True)
        await tab(pg, 'explore'); await pg.click('main [data-id=hrv]'); await pg.click('[data-range=M]'); await pg.wait_for_timeout(300); check('tags on chart', 'Tagged day' in await text(pg)); await shot(pg, 'hrv-tags')

        pg = await page('mode=none'); await shot(pg, 'first'); check('no tab bar before setup', await pg.locator('#tabs').is_hidden()); await pg.click('[data-do=grant]'); await pg.wait_for_timeout(300)
        check('grant leads to Today', 'Today' in await text(pg)); n = await pg.evaluate("__log.filter(x=>x[0]=='daily'&&x[1]=='steps').length"); check('one load after grant', n == 1, n)
        pg = await page('mode=empty'); await shot(pg, 'empty'); check('empty state', 'No readings yet' in await text(pg) and not pg.errs); await tab(pg, 'insights'); check('empty insights', not bad(await text(pg)) and not pg.errs, pg.errs); await pg.click('[data-do=new-exp]'); await tab(pg, 'explore'); await pg.click('.quiet [data-id=steps]'); await pg.wait_for_timeout(80); check('no-source help', 'Sync after device sync' in await text(pg))
        pg = await page('mode=missing'); check('unavailable state', 'isn’t available' in await text(pg))
        pg = await page('fail=hrv'); check('error shown, escaped', 'Rate limit <exceeded>' in await text(pg))
        async def steps_card(m): q = await page(m); return q, await text(q, '.card[data-id=steps]')
        pg, t = await steps_card('unranked=1'); check('unranked app still counted', '4,810' in t, t)
        pg, t = await steps_card('unranked=low'); check('tiny phone total does not hide the watch', '4,810' in t, t)
        pg, t = await steps_card('unranked=low&rawfail=old'); check('failed history read keeps today', '4,810' in t, t); await pg.click('.card[data-id=steps]'); await pg.wait_for_timeout(80); t = await text(pg); check('shows HC total and app', '14 steps today' in t and '4,810 steps today' in t, t[-600:])
        pg, t = await steps_card('unranked=low&rawfail=all'); await pg.click('.card[data-id=steps]'); await pg.wait_for_timeout(80); check('raw failure is visible', 'quota exceeded' in await text(pg))
        pg = await page(hash='#privacy'); check('privacy intent page', 'internet permission' in await text(pg))
        for i, seed in enumerate(['%237A5AF0', '%23B3261E', '%235B7F1E']):
            pg = await page('seed=' + seed, dark=i == 1); await shot(pg, f'seed{i}'); got = await pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--primary')"); check(f'wallpaper colours {i}', got and got != '#006879', got)
        pg = await page('seed=%237A5AF0', dark=True); await tab(pg, 'explore'); await pg.click('main [data-id=sleep]'); await pg.wait_for_timeout(500); await shot(pg, 'sleep-dark')
        pg = await page(width=320, locale='de-DE', tz='Europe/Berlin'); check('fits 320px', await overflow(pg) <= 0); await shot(pg, 'narrow', True)
        for tb in ['explore', 'insights']: await tab(pg, tb); check(f'{tb} fits 320px', await overflow(pg) <= 0)
        check('metric by default abroad', 'kg' in await text(pg)); check('no errors abroad', not pg.errs, pg.errs)
        await b.close()
    print(f'{len(fails)} failed'); sys.exit(bool(fails))
asyncio.run(main())
