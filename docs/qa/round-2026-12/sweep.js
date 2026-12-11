const { chromium } = require('playwright')
const fs = require('fs')
const BASE = 'http://localhost:4173'
const OUT = process.argv[2]
const ACCOUNTS = (process.argv[3] || 'hr.demo,mgmt.demo,gaza.manager,camp2.c1,yousef').split(',')
fs.mkdirSync(OUT + '/shots', { recursive: true })
const combos = [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]
const results = []

async function login(u) {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ username: u, password: '123456' }) })
  return r.json()
}

async function inspect(page, width) {
  return page.evaluate((width) => {
    const out = { overflow: [], arabicDigits: [], h24: [], latin: [] }
    const doc = document.documentElement
    out.docScroll = doc.scrollWidth - doc.clientWidth
    // Elements reaching outside the viewport and not inside a scrolling box.
    const scrollable = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX) && p !== document.body && p !== doc) return true } return false }
    for (const el of document.querySelectorAll('table, .card, section, header, main *')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || getComputedStyle(el).position === 'fixed') continue
      if ((r.left < -2 || r.right > width + 2) && !scrollable(el)) { out.overflow.push(`${el.tagName.toLowerCase()}.${(el.className && el.className.baseVal === undefined ? el.className : '').toString().split(' ').slice(0, 2).join('.')} [${Math.round(r.left)}..${Math.round(r.right)}]`); if (out.overflow.length > 6) break }
    }
    // Tables wider than their scroll box (scroll needed) — informative.
    out.tables = [...document.querySelectorAll('table')].map((t) => { const p = t.parentElement; return p && t.scrollWidth > p.clientWidth + 2 ? `${t.scrollWidth}>${p.clientWidth}` : null }).filter(Boolean)
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const seen = new Set()
    while (walker.nextNode()) {
      const n = walker.currentNode
      const el = n.parentElement
      if (!el || el.closest('script,style,svg,input,textarea,[dir=ltr] code') ) continue
      if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue
      const t = n.textContent.trim(); if (!t) continue
      if (/[٠-٩۰-۹]/.test(t)) out.arabicDigits.push(t.slice(0, 60))
      const m = t.match(/\b(0\d|1[3-9]|2[0-3]):[0-5]\d\b/g)
      if (m) { const ctx = (el.closest('td,li,div,p,span')?.textContent || t).trim(); if (!/[صم]/.test(ctx.slice(ctx.indexOf(m[0]), ctx.indexOf(m[0]) + 12))) out.h24.push(ctx.slice(0, 60)) }
      for (const w of t.match(/[A-Za-z][A-Za-z_.-]{2,}/g) || []) if (!seen.has(w)) { seen.add(w); out.latin.push(w) }
    }
    out.title = document.querySelector('h1')?.textContent?.trim() || document.title
    out.errorBox = [...document.querySelectorAll('.error, [role=alert], .route-error')].map((e) => e.textContent.trim().slice(0, 80)).filter(Boolean)
    return out
  }, width)
}

;(async () => {
  const browser = await chromium.launch()
  for (const acct of ACCOUNTS) {
    const auth = await login(acct)
    if (!auth.token) { results.push({ acct, fatal: JSON.stringify(auth).slice(0, 200) }); continue }
    let routes = null
    for (const [width, theme] of combos) {
      const ctx = await browser.newContext({ viewport: { width, height: width > 800 ? 900 : 844 }, locale: 'ar', serviceWorkers: 'block' })
      await ctx.addInitScript(([t, u, th]) => { localStorage.setItem('af-token', t); localStorage.setItem('af-user', u); localStorage.setItem('af-theme', th) }, [auth.token, JSON.stringify(auth.user), theme])
      const page = await ctx.newPage()
      let cur = { console: [], failed: [] }
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked/.test(m.text())) cur.console.push(`${m.type()}: ${m.text().slice(0, 200)}`) })
      page.on('pageerror', (e) => cur.console.push('pageerror: ' + e.message.slice(0, 200)))
      page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) cur.failed.push(`${r.status()} ${r.url().replace(BASE, '')}`) })
      if (!routes) {
        await page.goto(BASE + '/', { waitUntil: 'networkidle' })
        routes = await page.$$eval('aside.sb a[href]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))])
        routes = [...new Set([...(routes.length ? routes : ['/']), '/account', '/more', '/guide'])]
      }
      for (const route of routes) {
        cur = { console: [], failed: [] }
        const t0 = Date.now()
        try {
          await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 30000 })
          await page.waitForFunction(() => !document.querySelector('.loading-block, .spinner, .skeleton'), null, { timeout: 15000 }).catch(() => cur.console.push('still loading after 15s'))
        } catch (e) { cur.console.push('nav: ' + e.message.slice(0, 120)) }
        const ms = Date.now() - t0
        const info = await inspect(page, width).catch((e) => ({ err: e.message }))
        const problem = cur.console.length || cur.failed.length || info.docScroll > 0 || (info.overflow || []).length || (info.arabicDigits || []).length || (info.h24 || []).length || (info.errorBox || []).length
        let shot = null
        if (problem) { shot = `shots/${acct}_${route.replace(/\W+/g, '_') || 'home'}_${width}_${theme}.png`; await page.screenshot({ path: OUT + '/' + shot, fullPage: true }).catch(() => {}) }
        // Dialogs: only once per route at 1440 light.
        const dialogs = []
        {
          const SEL = '.af-actions button, .home-head button, tbody tr, .att-times, button.row, .rows .row[role=button], [data-row] button'
          const btns = await page.$$(SEL)
          for (let i = 0; i < Math.min(btns.length, 8); i++) {
            const b = (await page.$$(SEL))[i]; if (!b || !(await b.isVisible())) continue
            const label = (await b.innerText().catch(() => '')).trim() || (await b.getAttribute('aria-label')) || '?'
            if (/خروج|حذف|إرسال|اعتماد|طباعة|PDF|تصدير|تنزيل/.test(label)) continue
            cur.console = []
            await b.click({ timeout: 3000 }).catch(() => {})
            await page.waitForTimeout(700)
            const d = await page.$('dialog[open], .dialog[open], [role=dialog]')
            if (d) {
              const di = await inspect(page, width)
              const dshot = `shots/${acct}_${route.replace(/\W+/g, '_')}_dlg${i}_${width}_${theme}.png`
              const bad = cur.console.length || di.arabicDigits.length || di.h24.length || di.overflow.length
              if (bad) await page.screenshot({ path: OUT + '/' + dshot })
              dialogs.push({ label, console: [...cur.console], arabicDigits: di.arabicDigits, h24: di.h24, overflow: di.overflow, shot: bad ? dshot : null })
              await page.keyboard.press('Escape'); await page.waitForTimeout(300)
              if (await page.$('dialog[open]')) await page.goto(BASE + route, { waitUntil: 'networkidle' })
            } else if (page.url() !== BASE + route) { dialogs.push({ label, navigated: page.url().replace(BASE, '') }); await page.goto(BASE + route, { waitUntil: 'networkidle' }) }
          }
        }
        results.push({ acct, route, width, theme, ms, console: cur.console, failed: cur.failed, ...info, shot, dialogs })
        process.stdout.write(`${acct} ${route} ${width} ${theme} ${ms}ms${problem ? ' !' : ''}\n`)
      }
      await ctx.close()
    }
  }
  fs.writeFileSync(OUT + '/results.json', JSON.stringify(results, null, 1))
  await browser.close()
})()
