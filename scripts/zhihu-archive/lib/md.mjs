// lib/md.mjs — HTML→Markdown 与图片 URL 规范化（唯一定义，避免各脚本复制漂移）
// 公式图（/equation?tex=…）每个 tex 都不同，绝不能参与"同一张图"的去重键
// 实测：281 篇里 2121 处图片引用，其中绝大多数是公式图；旧键把它们归一成 "equation"，
// 结果成品只渲染出 49 张 → 数学类分卷的公式几乎全丢
const imgKey = (u) => {
  const s = String(u)
  if (/zhihu\.com\/equation|\/latex|mathjax/i.test(s)) return s
  return s.replace(/[?#].*$/, '').split('/').pop().replace(/_(r|is|b|p|720w)\.(jpe?g|png|webp)$/i, '')
}
// 知乎图：_r/_is/_b/_p → _720w（正则必须放行尾部 ?query：实测 320/354 张带 query 曾被漏掉）
// 微信 mmbiz：剥 #imgIndex；其它原样
const imgSrc = (u) => /zhimg\.com/.test(u)
  ? String(u).replace(/_(r|is|b|p)\.(jpe?g|png|webp)(\?.*)?$/i, '_720w.$2$3')
  : String(u).replace(/#imgIndex=[^)]*$/, '')

function zh2md(html) {
  let s = String(html || '')
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  s = s.replace(/<img[^>]*(?:data-original|data-actualsrc|data-src|src)=["']([^"']+)["'][^>]*>/gi, (m, u) => `\n\n![图片](${String(u).replace(/"/g, '&quot;')})\n\n`)
  s = s.replace(/<img[^>]*>/gi, '')
  s = s.replace(/<figure[^>]*>/gi, '').replace(/<\/figure>/gi, '')
  s = s.replace(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi, (m, x) => `\n*${ci(x)}*\n`)
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (m, x) => '\n```\n' + x.replace(/<[^>]+>/g, '').trim() + '\n```\n')
  s = s.replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, (m, t, x) => `${'#'.repeat(+t[1])} ${ci(x)}`)
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, x) => '\n> ' + x.replace(/<br\s*\/?>/gi, '\n> ').replace(/<\/?[^>]+>/g, '').trim() + '\n')
  s = s.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (m, x) => '\n' + x.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `- ${ci(li)}\n`) + '\n')
  s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (m, x) => { let n = 1; return '\n' + x.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `${n++}. ${ci(li)}\n`) + '\n' })
  s = s.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, (m, x) => `**${ci(x)}**`)
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, (m, x) => `**${ci(x)}**`)
  s = s.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, (m, x) => `*${ci(x)}*`)
  s = s.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, u, x) => { const t = ci(x); return t ? `[${t}](${u})` : '' })
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<p[^>]*>/gi, '')
  s = s.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n')
  return s.trim()
  function ci(x) { return String(x).replace(/<[^>]+>/g, '').trim() }
}

export { zh2md, imgKey, imgSrc }
