// 端到端验证：原候选回查 → 领取复核 → 采用守卫 → 签出 → 再次核对（快照不可变、不重新请求素材）。
// 用 node 运行，window.localStorage 由内存垫片提供。
const mem = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  },
}

let assertCount = 0
function ok(cond, label) {
  assertCount++
  if (!cond) {
    console.error(`✗ ${label}`)
    process.exitCode = 1
  } else {
    console.log(`✓ ${label}`)
  }
}
function eq(actual, expected, label) {
  ok(actual === expected, `${label}（期望=${expected}，实际=${actual}）`)
}

const svc = await import('../src/api/local-service.ts')

// 1. 从最大绘制（/home, img.hero-banner）定位原次候选
const lookup = svc.lookupLcpCandidates('/home', 'img.hero-banner')
eq(lookup.candidates.length, 3, '同页面同标签定位到3个原候选')
eq(lookup.navigations.length, 3, '3个候选对应3次确切浏览器导航')
const resources = lookup.candidates.map((c) => c['资源地址'])
ok(resources.includes('https://cdn.example.com/hero-a.jpg'), '候选含第一轮资源 hero-a')
ok(resources.includes('https://cdn.example.com/hero-b.jpg'), '候选含第二轮资源 hero-b')
ok(
  new Date(lookup.candidates[0]['观测完成时刻']) < new Date(lookup.candidates[1]['观测完成时刻']),
  '候选按观测完成时刻升序（早完成在前）',
)

// 2. 同标签回查实际导航与资源（跨页面）
const tagNavs = svc.lookupTagNavigations('img.hero-banner')
eq(tagNavs.length, 4, '同标签共4次导航观测（含/products）')
ok(tagNavs.some((n) => n.pagePath === '/products'), '同标签可查出另一页面的实际导航')

// 3. 领取复核（未选定图片也允许，标签留空）
const claim = svc.openReview('/home', '')
ok(claim.ok, '值班人可领取当前发布页面复核（未选定图片）')
const reviews = svc.listEntries('review').items
const newReview = reviews[reviews.length - 1]
eq(String(newReview['复核状态']), '待复核', '新复核单为待复核')
eq(newReview['采用候选'], '', '领取时未采用任何候选')
eq(String(newReview['元素标签'] ?? ''), '', '领取时未选定元素标签')

// 未选标签时打开定位应被拦截（模拟面板 openPicker 的前置判断在组件层，这里直接验证采用守卫）
const blockedSign = svc.signOutReview(Number(newReview.id))
ok(!blockedSign.ok, '未采用实测不能签出意见')

// 4. 失效候选不可采用
const invalid = svc.listEntries('candidate').items.find((r) => r['登记编号'] === 'LCC-0003')
const adoptInvalid = svc.adoptCandidate(Number(newReview.id), Number(invalid.id))
ok(!adoptInvalid.ok && adoptInvalid.message.includes('失效'), '失效候选被拒绝采用')

// 5. 跨页面候选不可采用
const otherPage = svc.listEntries('candidate').items.find((r) => r['登记编号'] === 'LCC-0004')
const adoptWrongPage = svc.adoptCandidate(Number(newReview.id), Number(otherPage.id))
ok(!adoptWrongPage.ok, '页面不一致的候选被拒绝采用')

// 6. 采用较早完成且有效的浏览器证据 LCC-0001
const first = svc.listEntries('candidate').items.find((r) => r['登记编号'] === 'LCC-0001')
const adopt1 = svc.adoptCandidate(Number(newReview.id), Number(first.id))
ok(adopt1.ok, adopt1.message)
let adopted = svc.listEntries('review').items.find((r) => Number(r.id) === Number(newReview.id))
eq(String(adopted['复核状态']), '已采用待签出', '采用后进入已采用待签出')
eq(String(adopted['实际导航']), 'NAV-20261211-01', '快照固化确切导航')
eq(String(adopted['采用资源']), 'https://cdn.example.com/hero-a.jpg', '快照固化采用资源')
eq(String(adopted['阈值判定']), '达标(<2500ms)', '快照固化阈值判断')
eq(String(adopted['元素标签']), 'img.hero-banner', '采用时回填候选元素标签，支持同标签回查')

// 7. 签出意见
const sign = svc.signOutReview(Number(newReview.id))
ok(sign.ok, sign.message)
adopted = svc.listEntries('review').items.find((r) => Number(r.id) === Number(newReview.id))
eq(String(adopted['复核状态']), '已签出', '意见已签出')
eq(String(adopted.status), '已确认', '签出后记录状态为已确认')

// 8. 签出后不能再改采用的实测
const second = svc.listEntries('candidate').items.find((r) => r['登记编号'] === 'LCC-0002')
const reAdopt = svc.adoptCandidate(Number(newReview.id), Number(second.id))
ok(!reAdopt.ok, '已签出意见不能再改采用候选（复测不影响已出具意见）')

// 9. 再次核对：回查的是签出快照；篡改原候选后意见仍指向真正采用的原候选
const rows = (await import('../src/data/local-store.ts')).listRows('candidate')
const target = rows.find((r) => r['登记编号'] === 'LCC-0001')
const originalResource = target['资源地址']
target['资源地址'] = 'https://cdn.example.com/TAMPERED.jpg'
target['呈现时刻'] = '9999'
const { saveRows } = await import('../src/data/local-store.ts')
saveRows('candidate', rows)

const recheck = svc.recheckSignedReview(Number(newReview.id))
ok(recheck.ok, '再次核对成功')
eq(recheck.adopted.candidateNo, 'LCC-0001', '核对回查到真正采用的原候选编号')
eq(recheck.adopted.resource, originalResource, '核对返回签出时固化的资源（不受后续候选变更影响）')
eq(recheck.adopted.navigation, 'NAV-20261211-01', '核对返回确切导航')
ok(recheck.message.includes('达标'), '核对返回签出时的阈值判断')

// 10. 已有的播种复核单 REV-0001 同样可回查（签出时新候选才到达的场景）
const seeded = svc.listEntries('review').items.find((r) => r['登记编号'] === 'REV-0001')
const recheckSeed = svc.recheckSignedReview(Number(seeded.id))
ok(recheckSeed.ok && recheckSeed.adopted.candidateNo === 'LCC-0001', '已出具意见仍能回查采用的原候选')

// 11. 未签出的复核不能再次核对
const openOne = svc.listEntries('review').items.find((r) => String(r['复核状态']) === '待复核')
if (openOne) {
  const r = svc.recheckSignedReview(Number(openOne.id))
  ok(!r.ok, '待复核单不能执行再次核对')
}

// 12. 新复核可选择刚完成的同位置复测 LCC-0002（此时它仍是有效候选）
const claim2 = svc.openReview('/home', 'img.hero-banner')
ok(claim2.ok, '可再领取一张复核选择复测候选')
const r2 = svc.listEntries('review').items[svc.listEntries('review').items.length - 1]
const adopt2 = svc.adoptCandidate(Number(r2.id), Number(second.id))
ok(adopt2.ok, '刚完成的同候选复测可以被采用')
const signed2 = svc.signOutReview(Number(r2.id))
ok(signed2.ok, '复测意见可签出')
const final2 = svc.listEntries('review').items.find((r) => Number(r.id) === Number(r2.id))
eq(String(final2['实际导航']), 'NAV-20261211-02', '复测意见指向第二轮导航')

console.log(`\n共 ${assertCount} 项断言`)
