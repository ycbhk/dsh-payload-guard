window.__ModuleLoader__.load({
  id: 'dsh-payload-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useId, useRef, useState } = React

    const NS = 'dsh-payload-guard'
    const PATH = '/api/payload-guard/settings'
    const FALLBACK_DEFAULTS = { keepImages: 2, dryRun: false }

    const CSS = `
.iw-section{display:flex;flex-direction:column;gap:24px;width:100%;min-width:0;padding:8px 0;box-sizing:border-box;color:var(--dsw-alias-label-primary)}
.iw-section *{box-sizing:border-box}
.iw-header{display:flex;flex-direction:column;gap:6px;min-width:0}
.iw-title{margin:0;font-size:18px;line-height:28px;font-weight:500;color:var(--dsw-alias-label-primary)}
.iw-intro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.iw-group{display:flex;flex-direction:column;gap:10px;min-width:0}
.iw-group-title{margin:0;font-size:13px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}
.iw-card{min-width:0;padding:0 16px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl,16px);background:var(--dsw-alias-bg-layer-2)}
.iw-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}
.iw-row:last-child{border-bottom:none}
.iw-row-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.iw-label{font-size:14px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}
.iw-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.iw-steps{display:inline-flex;align-items:center;gap:4px;padding:3px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);flex:none}
.iw-step{min-width:32px;height:30px;padding:0 6px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}
.iw-step:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.iw-step[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600;background:var(--dsw-alias-bg-layer-1)}
.iw-step:disabled,.iw-switch:disabled,.iw-btn:disabled{opacity:0.55;cursor:default}
.iw-step:focus-visible,.iw-switch:focus-visible,.iw-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.iw-switch-wrap{display:inline-flex;align-items:center;gap:10px;flex:none}
.iw-switch-state{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);min-width:42px;text-align:right}
.iw-switch{position:relative;width:38px;height:22px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);cursor:pointer;transition:background-color 0.15s ease,border-color 0.15s ease;flex:none}
.iw-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base);border:0.5px solid var(--dsw-alias-border-l2);transition:transform 0.15s ease}
.iw-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.iw-switch[aria-checked="true"]::after{transform:translateX(16px)}
.iw-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.iw-btn{height:32px;padding:0 14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
.iw-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.iw-btn-primary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3);font-weight:500}
.iw-btn-primary:hover:not(:disabled){background:var(--dsw-alias-label-primary);opacity:0.88}
.iw-status{margin:0;font-size:12px;line-height:18px;min-height:18px;color:var(--dsw-alias-label-secondary)}
.iw-status[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}
.iw-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.iw-note{margin:0;padding:14px 16px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.iw-loading{padding:16px 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.iw-error-card{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0;flex-wrap:wrap}
@media (max-width:520px){.iw-row{flex-direction:column;align-items:stretch;gap:12px}.iw-steps{align-self:flex-start;flex-wrap:wrap}.iw-switch-wrap{align-self:flex-start}.iw-switch-state{text-align:left}}
`

    async function readJson(response) {
      try {
        return await response.json()
      } catch {
        return null
      }
    }

    class UiError extends Error {}

    function describeError(body, t) {
      const code = body !== null && typeof body === 'object' ? body.code : undefined
      switch (code) {
        case 'INVALID_KEEP_IMAGES': return t('error.keep')
        case 'INVALID_DRY_RUN': return t('error.dry')
        case 'NO_CHANGES': return t('error.noChanges')
        case 'INVALID_BODY': return t('error.body')
        case 'SETTINGS_UNAVAILABLE': return t('error.unavailable')
        case 'NO_NAMESPACE': return t('error.namespace')
        case 'SAVE_FAILED': return t('error.saveRejected')
        default: return t('error.unknown')
      }
    }

    function createPanel(t) {
      return function ImageWindowSettings() {
        const headingId = useId()
        const keepLabelId = useId()
        const keepHintId = useId()
        const dryLabelId = useId()
        const dryHintId = useId()
        const alive = useRef(true)
        const [phase, setPhase] = useState('loading')
        const [values, setValues] = useState(null)
        const [draft, setDraft] = useState(null)
        const [defaults, setDefaults] = useState(FALLBACK_DEFAULTS)
        const [limits, setLimits] = useState({ min: 1, max: 8 })
        const [saving, setSaving] = useState(false)
        const [status, setStatus] = useState({ tone: 'idle', text: '' })

        const load = useCallback(async () => {
          setPhase('loading')
          setStatus({ tone: 'idle', text: '' })
          try {
            const response = await fetch(PATH, { credentials: 'same-origin', cache: 'no-store' })
            const body = await readJson(response)
            if (!response.ok || !body || body.ok !== true) throw new UiError(describeError(body, t))
            if (!alive.current) return
            const next = body.values || FALLBACK_DEFAULTS
            setValues(next)
            setDraft(next)
            setDefaults(body.defaults || FALLBACK_DEFAULTS)
            setLimits({
              min: Number.isInteger(body?.limits?.keepImages?.min) ? body.limits.keepImages.min : 1,
              max: Number.isInteger(body?.limits?.keepImages?.max) ? body.limits.keepImages.max : 8,
            })
            setPhase('ready')
          } catch (error) {
            if (!alive.current) return
            console.error('[dsh-payload-guard] failed to load settings', error)
            setPhase('error')
            const detail = error instanceof UiError ? error.message : ''
            setStatus({ tone: 'error', text: t('error.load') + (detail ? ': ' + detail : '') })
          }
        }, [])

        useEffect(() => {
          alive.current = true
          load()
          return () => { alive.current = false }
        }, [load])

        const dirty = phase === 'ready' && values !== null && draft !== null
          && (draft.keepImages !== values.keepImages || draft.dryRun !== values.dryRun)

        const save = async () => {
          if (saving || !dirty || draft === null) return
          setSaving(true)
          setStatus({ tone: 'idle', text: '' })
          try {
            const response = await fetch(PATH, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ keepImages: draft.keepImages, dryRun: draft.dryRun }),
            })
            const body = await readJson(response)
            if (!response.ok || !body || body.ok !== true) throw new UiError(describeError(body, t))
            if (!alive.current) return
            const next = body.values || draft
            setValues(next)
            setDraft(next)
            if (body.defaults) setDefaults(body.defaults)
            if (body.limits && body.limits.keepImages) {
              setLimits({ min: body.limits.keepImages.min, max: body.limits.keepImages.max })
            }
            setStatus({ tone: 'success', text: t('saved') })
          } catch (error) {
            if (!alive.current) return
            console.error('[dsh-payload-guard] failed to save settings', error)
            const detail = error instanceof UiError ? error.message : ''
            setStatus({ tone: 'error', text: t('error.save') + (detail ? ': ' + detail : '') })
          } finally {
            if (alive.current) setSaving(false)
          }
        }

        const resetDefaults = () => {
          setDraft({
            keepImages: Number.isInteger(defaults.keepImages) ? defaults.keepImages : FALLBACK_DEFAULTS.keepImages,
            dryRun: defaults.dryRun === true,
          })
          setStatus({ tone: 'idle', text: '' })
        }

        const choices = []
        if (draft !== null) {
          for (let n = limits.min; n <= limits.max; n += 1) choices.push(n)
        }

        return h('div', { className: 'iw-section' },
          h('div', { className: 'iw-header' },
            h('h2', { id: headingId, className: 'iw-title' }, t('title')),
            h('p', { className: 'iw-intro' }, t('intro')),
          ),
          phase === 'loading' && h('div', { className: 'iw-card' },
            h('div', { className: 'iw-loading', role: 'status' }, t('loading')),
          ),
          phase === 'error' && h('div', { className: 'iw-card' },
            h('div', { className: 'iw-error-card' },
              h('p', { className: 'iw-status', 'data-tone': 'error', role: 'alert' }, status.text || t('error.load')),
              h('button', { type: 'button', className: 'iw-btn', onClick: load }, t('retry')),
            ),
          ),
          phase === 'ready' && draft !== null && h(React.Fragment, null,
            h('section', { className: 'iw-group', 'aria-labelledby': headingId + '-window' },
              h('h3', { id: headingId + '-window', className: 'iw-group-title' }, t('group.window')),
              h('div', { className: 'iw-card' },
                h('div', { className: 'iw-row' },
                  h('div', { className: 'iw-row-main' },
                    h('span', { id: keepLabelId, className: 'iw-label' }, t('keep.title')),
                    h('p', { id: keepHintId, className: 'iw-hint' }, t('keep.hint')),
                  ),
                  h('div', { className: 'iw-steps', role: 'group', 'aria-labelledby': keepLabelId, 'aria-describedby': keepHintId },
                    choices.map((n) => h('button', {
                      key: n,
                      type: 'button',
                      className: 'iw-step',
                      'aria-pressed': draft.keepImages === n ? 'true' : 'false',
                      'aria-label': t('keep.choice') + ' ' + String(n),
                      disabled: saving,
                      onClick: () => {
                        setDraft((previous) => previous === null ? previous : { ...previous, keepImages: n })
                        setStatus({ tone: 'idle', text: '' })
                      },
                    }, String(n))),
                  ),
                ),
                h('div', { className: 'iw-row' },
                  h('div', { className: 'iw-row-main' },
                    h('span', { id: dryLabelId, className: 'iw-label' }, t('dry.title')),
                    h('p', { id: dryHintId, className: 'iw-hint' }, t('dry.hint')),
                  ),
                  h('div', { className: 'iw-switch-wrap' },
                    h('span', { className: 'iw-switch-state' }, draft.dryRun ? t('on') : t('off')),
                    h('button', {
                      type: 'button',
                      role: 'switch',
                      className: 'iw-switch',
                      'aria-checked': draft.dryRun ? 'true' : 'false',
                      'aria-labelledby': dryLabelId,
                      'aria-describedby': dryHintId,
                      disabled: saving,
                      onClick: () => {
                        setDraft((previous) => previous === null ? previous : { ...previous, dryRun: !previous.dryRun })
                        setStatus({ tone: 'idle', text: '' })
                      },
                    }),
                  ),
                ),
              ),
            ),
            h('section', { className: 'iw-group' },
              h('div', { className: 'iw-actions' },
                h('button', {
                  type: 'button',
                  className: 'iw-btn iw-btn-primary',
                  disabled: saving || !dirty,
                  onClick: save,
                }, saving ? t('saving') : t('save')),
                h('button', {
                  type: 'button',
                  className: 'iw-btn',
                  disabled: saving,
                  onClick: resetDefaults,
                }, t('reset')),
                h('span', { className: 'iw-hint' }, dirty ? t('unsaved') : t('applyHint')),
              ),
              h('p', {
                className: 'iw-status',
                'data-tone': status.tone,
                role: status.tone === 'error' ? 'alert' : 'status',
                'aria-live': 'polite',
              }, status.text),
              h('p', { className: 'iw-hint' }, t('persistNote')),
            ),
            h('section', { className: 'iw-group' },
              h('h3', { className: 'iw-group-title' }, t('backstop.title')),
              h('p', { className: 'iw-note' }, t('backstop.body')),
            ),
            h('section', { className: 'iw-group' },
              h('h3', { className: 'iw-group-title' }, t('guard.title')),
              h('p', { className: 'iw-note' }, t('guard.body')),
            ),
          ),
        )
      }
    }

    function installStyles() {
      if (typeof document === 'undefined') return undefined
      const tag = document.createElement('style')
      tag.dataset.dshPayloadGuard = '1'
      tag.textContent = CSS
      document.head.append(tag)
      return () => { tag.remove() }
    }

    return {
      name: 'dsh-payload-guard',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, {
            zh: {
              'nav': '报文守卫',
              'title': '报文守卫',
              'intro': '监控并压缩每次模型请求的报文：保留最近的图片，裁剪超长工具结果，并记录请求体分类估算。更早的历史图片会变成带本地路径的文字占位符，需要时模型可以用 read_image 重新读取。',
              'group.window': '历史图片窗口',
              'keep.title': '保留最近图片数',
              'keep.hint': '默认 2，建议 1–3。数值越小报文越省；调大后模型能直接看到更多尚未卸载的旧图。',
              'keep.choice': '保留最近图片数',
              'dry.title': '演练模式',
              'dry.hint': '开启后只在 DSH 日志里记录将被卸载的图片位置（消息序号与图片序号），不写入 image/offload 事件。适合先观察命中情况。',
              'on': '已开启',
              'off': '已关闭',
              'save': '保存',
              'saving': '保存中…',
              'reset': '恢复默认值',
              'saved': '设置已保存',
              'loading': '正在读取设置…',
              'applyHint': '修改后点击“保存”生效。',
              'unsaved': '有未保存的更改。',
              'persistNote': '卸载是持久决定：保存更小的保留数只影响之后的请求，之后调大也不会恢复已卸载的旧图。占位文本保留附件路径，模型需要时可用 read_image 重新读取。',
              'retry': '重试',
              'error.load': '读取设置失败',
              'error.save': '保存失败',
              'error.keep': '保留数量必须是 1 到 8 之间的整数。',
              'error.dry': '演练模式的值无效。',
              'error.noChanges': '没有可保存的改动。',
              'error.body': '请求格式无效。',
              'error.unavailable': '设置服务不可用，无法保存。',
              'error.namespace': '找不到插件配置项，无法保存。',
              'error.saveRejected': '设置服务拒绝了本次保存，请重试。',
              'error.unknown': '未知错误',
              'backstop.title': '提供方兜底上限',
              'backstop.body': 'llm-pi-ai 中的 reallyai、reallyai-gpt 与 maas 路由已配置兜底预算：单次请求最多 3 张图片、2 MiB base64 图片载荷，图片按约 1024×1024 像素、单张约 0.5 MiB 原始字节缩放；超限时由内置插件 dsh-compaction-image-offload 卸载最旧的图片。若之后修改了 llm-pi-ai 的图片预算，以实际配置为准。',
              'guard.title': '自动守卫（固定规则）',
              'guard.body': '估算请求体超过 2.5 MiB 时，本次请求的图片窗口自动收紧到最新 1 张；超过 4 MiB 时主动裁剪历史工具结果；超过 6 MiB 时记录 PAYLOAD_OVER_BUDGET 告警但不阻断请求。每个请求的估算写入 DSH 日志（payload-guard payload / payload-guard request）。',
            },
            en: {
              'nav': 'Payload guard',
              'title': 'Payload guard',
              'intro': 'Monitors and reduces every model request payload: keeps recent images, trims oversized tool results, and logs a content-free byte breakdown. Older history images become text placeholders with their local paths, which the model can reopen with read_image when needed.',
              'group.window': 'Historical image window',
              'keep.title': 'Recent images to keep',
              'keep.hint': 'Default 2; 1–3 is recommended. Smaller values reduce the request payload; raising the limit lets the model see more older images that have not already been offloaded.',
              'keep.choice': 'Recent images to keep',
              'dry.title': 'Dry-run mode',
              'dry.hint': 'When on, only the positions of images that would be offloaded (message sequence and image index) are written to the DSH log; no image/offload event is appended. Useful for observing what would be dropped.',
              'on': 'On',
              'off': 'Off',
              'save': 'Save',
              'saving': 'Saving…',
              'reset': 'Restore defaults',
              'saved': 'Settings saved',
              'loading': 'Loading settings…',
              'applyHint': 'Change values, then select Save.',
              'unsaved': 'You have unsaved changes.',
              'persistNote': 'Offloading is permanent: saving a smaller limit affects later requests, and raising it again will not restore images that were already offloaded. Placeholders keep the attachment path so the model can reopen an image with read_image.',
              'retry': 'Retry',
              'error.load': 'Could not load settings',
              'error.save': 'Could not save settings',
              'error.keep': 'The keep count must be an integer from 1 to 8.',
              'error.dry': 'The dry-run value is invalid.',
              'error.noChanges': 'There are no changes to save.',
              'error.body': 'The request body is invalid.',
              'error.unavailable': 'The settings service is unavailable; nothing was saved.',
              'error.namespace': 'Could not locate this plugin entry; nothing was saved.',
              'error.saveRejected': 'The settings service rejected this save. Try again.',
              'error.unknown': 'Unknown error',
              'backstop.title': 'Provider backstop limits',
              'backstop.body': 'The reallyai, reallyai-gpt, and maas routes in llm-pi-ai have backstop budgets: at most 3 images and 2 MiB of base64 image payload per request, with images scaled to about a 1024×1024 pixel budget and about 0.5 MiB of raw bytes each. When exceeded, the built-in dsh-compaction-image-offload plugin removes the oldest images. If llm-pi-ai image budgets are changed later, the actual configuration wins.',
              'guard.title': 'Automatic guard (fixed rules)',
              'guard.body': 'When an estimated request exceeds 2.5 MiB, the image window shrinks to the newest 1 image for that request. Above 4 MiB, historical tool results are proactively pruned. Above 6 MiB, a PAYLOAD_OVER_BUDGET warning is logged without blocking the request. Per-request estimates are written to the DSH log (payload-guard payload / payload-guard request).',
            },
          }),
          'dsh-payload-guard: locale',
        )
        ctx.effect(installStyles, 'dsh-payload-guard: styles')
        const t = ctx.locale.bind(NS)
        const Panel = createPanel(t)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'payload-guard',
          order: 55,
          label: () => t('nav'),
          locale: NS,
        }, Panel))
      },
    }
  },
})
