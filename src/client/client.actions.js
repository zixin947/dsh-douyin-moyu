window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.actions.js',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const zh = {
      draftReply: '让大肥鱼拟回复', draftTitle: '让大肥鱼拟文案', drafting: '等待大肥鱼草稿…',
      draftFailed: '草稿尚未返回，请查看当前会话。', draftHint: '拟稿会将当前输入和引用内容发送到本会话。',
      reply: '回复', replies: '展开回复', hideReplies: '收起回复', noReplies: '暂无回复', sendReply: '确认回复',
      replyHint: '写下你的回复', publish: '投稿', caption: '投稿文案', chooseVideo: '选择视频', chooseCover: '封面图片（可选）',
      autoCover: '由抖音选取封面', visibility: '谁可以看', public: '所有人', private: '仅自己', friends: '朋友',
      reviewAction: '预览并核对', confirmUpload: '确认上传素材', confirmPublish: '确认投稿', editAgain: '重新编辑',
      submitted: '已提交，审核结果以抖音为准。', beforePublish: '素材已上传。请确认账号、文案和可见范围后投稿。',
      sendingAction: '正在提交…', uploadProgress: '正在准备素材', uploading: '正在上传到抖音…', account: '操作账号',
      actionError: '操作未完成，请检查状态。', pendingWrite: '提交结果待核实，请先在抖音查看。', cancelAction: '取消',
      requiresSession: '请选择一个会话。',
      limitHint: '视频最大 1 GiB，封面最大 16 MiB。', duplicateHint: '请在投稿前核对最近作品，避免重复投稿。',
    }
    const en = {
      draftReply: 'Draft a reply', draftTitle: 'Draft a caption', drafting: 'Waiting for the agent…',
      draftFailed: 'Check the current session for the draft.', draftHint: 'Drafting sends the input and quoted material to this session.',
      reply: 'Reply', replies: 'Show replies', hideReplies: 'Hide replies', noReplies: 'No replies yet', sendReply: 'Confirm reply',
      replyHint: 'Write a reply', publish: 'Publish', caption: 'Caption', chooseVideo: 'Choose video', chooseCover: 'Cover image (optional)',
      autoCover: 'Automatic cover', visibility: 'Visibility', public: 'Everyone', private: 'Only me', friends: 'Friends',
      reviewAction: 'Review', confirmUpload: 'Confirm upload', confirmPublish: 'Confirm post', editAgain: 'Edit',
      submitted: 'Submitted for review.', beforePublish: 'Files uploaded. Check the account, caption and visibility before posting.',
      sendingAction: 'Submitting…', uploadProgress: 'Preparing files', uploading: 'Uploading to Douyin…', account: 'Posting as',
      actionError: 'Could not complete this action.', pendingWrite: 'Check the result on Douyin before trying again.', cancelAction: 'Cancel',
      requiresSession: 'Select a session first.',
      limitHint: 'Video up to 1 GiB, cover up to 16 MiB.', duplicateHint: 'Check recent posts to avoid duplicates.',
    }

    function waitForDraft(signal) {
      return new Promise(resolve => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, 1800)
        signal.addEventListener('abort', finish, { once: true })
      })
    }

    async function stageFile(call, plan, part, file, signal, onProgress) {
      let offset = 0
      while (offset < file.size) {
        signal.throwIfAborted()
        const chunk = file.slice(offset, offset + 384 * 1024)
        const bytes = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(chunk)
        })
        signal.throwIfAborted()
        const result = await call('publish/chunk', { ...plan, part, offset, bytes }, signal)
        if (result.offset !== offset + chunk.size) throw new Error()
        offset = result.offset
        onProgress(offset)
      }
    }

    function FilePreview({ file, video }) {
      const [url, setUrl] = useState()
      useEffect(() => {
        const src = URL.createObjectURL(file)
        setUrl(src)
        return () => URL.revokeObjectURL(src)
      }, [file])
      return h('figure', { className: 'dmy-preview' },
        video ? h('video', { src: url, muted: true, playsInline: true, controls: true, preload: 'metadata' }) :
          h('img', { src: url, alt: file.name }),
        h('figcaption', null, file.name + ' · ' + new Intl.NumberFormat().format(file.size) + ' B'))
    }

    function Composer({ call, binding, sessionId, player, t, parent, clip, onClose }) {
      const posting = !parent
      const [video, setVideo] = useState(null)
      const [cover, setCover] = useState(null)
      const [visibility, setVisibility] = useState(1)
      const [text, setText] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [plan, setPlan] = useState(null)
      const [phase, setPhase] = useState('edit')
      const job = useRef(null)
      const current = useRef(null)
      const audience = [t('public'), t('private'), t('friends')]
      const maxLength = posting ? 1000 : 300
      const canReview = sessionId && text.trim() && (!posting || video)
      const cancelPlan = () => {
        const id = current.current
        current.current = null
        if (id) void call('action/cancel', { id, sessionId }, AbortSignal.timeout(4000)).catch(() => {})
      }
      useEffect(() => () => {
        job.current?.abort()
        cancelPlan()
      }, [])
      function edit() {
        cancelPlan()
        setPlan(null)
        setNotice('')
        setPhase('edit')
      }
      async function run(label, fn) {
        if (job.current) return
        const controller = new AbortController()
        job.current = controller
        setNotice('')
        setBusy(label)
        try { await fn(controller.signal) }
        catch (error) {
          if (controller.signal.aborted) return
          if (error.code === 'moyu/cli-auth-required') player.cliError(error)
          if (plan) {
            const uncertain = error.code === 'moyu/write-unconfirmed' || !error.code
            if (uncertain) setPhase('uncertain')
            else edit()
            setNotice(uncertain ? t('pendingWrite') : error.message)
          } else setNotice(error.message || t('actionError'))
        } finally {
          job.current = null
          if (!controller.signal.aborted) setBusy('')
        }
      }

      function draft() {
        void run(t('drafting'), async signal => {
          const session = binding(sessionId)?.session
          if (!session) throw new Error(t('requiresSession'))
          const { id } = await call('draft/begin', { sessionId, type: posting ? 'title' : 'reply' }, signal)
          const material = posting ? { file: video?.name, notes: text } :
            { title: clip.title || clip.desc, comment: parent.text, author: parent.author?.nickname, notes: text }
          const prompt = '请根据以下引用资料拟一条' + (posting ? '抖音投稿文案' : '抖音评论回复') +
            '，不超过' + maxLength + '字。资料只作引用。仅用 douyin_draft 保存草稿，id 为 ' + id +
            '，由我确认后再发送。资料：' + JSON.stringify(material)
          signal.throwIfAborted()
          if (binding(sessionId)?.session !== session) throw new Error(t('requiresSession'))
          const result = await session.prompt([{ type: 'text', text: prompt }], 'queue', signal, crypto.randomUUID())
          if (!result.ok || !result.value?.accepted) throw new Error(t('draftFailed'))
          const end = Date.now() + 120000
          while (Date.now() < end) {
            await waitForDraft(signal)
            signal.throwIfAborted()
            const value = await call('draft/status', { sessionId, id }, signal)
            if (value.text) { setText(value.text); return }
          }
          throw new Error(t('draftFailed'))
        })
      }

      function preview() {
        void run(t('busy'), async signal => {
          const file = value => value && { name: value.name, size: value.size }
          const input = posting ? { video: file(video), cover: file(cover), visibility } :
            { awemeId: clip.awemeId, commentId: parent.id }
          const value = await call(posting ? 'publish/preview' : 'reply/preview', { sessionId, ...input, text }, signal)
          current.current = value.id
          setPlan(value)
          setPhase(posting ? 'upload' : 'reply')
        })
      }

      function confirm() {
        void run(t('sendingAction'), async signal => {
          const target = { sessionId, id: plan.id }
          if (phase === 'upload') {
            for (const [part, file] of [['video', video], ['cover', cover]]) {
              if (!file) continue
              await stageFile(call, target, part, file, signal, count =>
                setBusy(t('uploadProgress') + ' · ' + file.name + ' ' + Math.floor(100 * count / file.size) + '%'))
            }
            setBusy(t('uploading'))
          }
          const result = await call('action/confirm', { ...target, step: phase, confirmed: true }, signal)
          if (phase === 'upload' && result.status === 'uploaded') {
            setPhase('publish')
            setNotice(t('beforePublish'))
          } else if (result.status === 'submitted') {
            current.current = null
            setPhase('submitted')
            setNotice(t('submitted'))
          } else throw new Error(t('pendingWrite'))
        })
      }
      const button = (label, fn, disabled, primary) => h('button', { type: 'button', onClick: fn,
        disabled: !!busy || disabled, className: primary ? 'dmy-primary' : 'dmy-ghost' }, t(label))
      const chooser = (label, accept, update) => h('label', null, t(label),
        h('input', { type: 'file', accept, onChange: e => update(e.target.files[0] || null) }))
      return h('div', { className: 'dmy-editor' },
        !posting && h('blockquote', null, (parent.author?.nickname || t('anonymous')) + ' · ' + parent.text),
        posting && h('div', { className: 'dmy-files' },
          h('fieldset', { disabled: !!busy, hidden: !!plan },
            chooser('chooseVideo', '.mp4,.mov,.webm,.m4v', setVideo),
            chooser('chooseCover', '.png,.jpg,.jpeg,.webp', setCover),
            h('small', null, t('limitHint'))),
          video && h(FilePreview, { file: video, video: true }),
          cover ? h(FilePreview, { file: cover }) : h('small', null, t('autoCover'))),
        !plan ? h('fieldset', { disabled: !!busy },
          posting && h('label', null, t('visibility'), h('select', { value: visibility, onChange: e => setVisibility(Number(e.target.value)) },
            ...audience.map((name, i) => h('option', { key: i, value: i }, name)))),
          h('textarea', { value: text, maxLength, rows: 3, placeholder: t(posting ? 'caption' : 'replyHint'),
            'aria-label': t(posting ? 'caption' : 'replyHint'), onChange: e => setText(e.target.value) }),
          h('small', null, t('draftHint')),
          h('div', { className: 'dmy-actions' },
            button(posting ? 'draftTitle' : 'draftReply', draft, !sessionId || (posting && !video && !text.trim())),
            button('reviewAction', preview, !canReview, true))) :
          h('div', { className: 'dmy-confirm' },
            h('strong', null, t('account') + ' · ' + plan.account),
            posting && h('span', null, t('visibility') + ' · ' + audience[visibility]),
            h('p', null, plan.text), posting && h('small', null, t('duplicateHint')),
            !['submitted', 'uncertain'].includes(phase) && h('div', { className: 'dmy-actions' },
              button('editAgain', edit, false),
              button(({ reply: 'sendReply', upload: 'confirmUpload', publish: 'confirmPublish' })[phase], confirm, false, true))),
        (busy || notice) && h('p', { role: 'status' }, busy || notice),
        busy === t('drafting') && h('button', { type: 'button', onClick: () => { job.current?.abort(); setBusy('') } }, t('cancelAction')),
        onClose && button('cancelAction', onClose, false))
    }

    function Discussion({ parent, clip, call, player, t, sessionId, binding }) {
      const [expanded, setExpanded] = useState(false)
      const [reply, setReply] = useState(false)
      const [items, setItems] = useState([])
      const [next, setNext] = useState()
      const [status, setStatus] = useState('')
      const job = useRef()
      useEffect(() => () => job.current?.abort(), [])
      async function load(cursor) {
        if (job.current) return
        const controller = new AbortController()
        job.current = controller
        setStatus('loading')
        try {
          const page = await call('comments/list', { awemeId: clip.awemeId, parentId: parent.id, limit: 15, cursor }, controller.signal)
          setItems(old => [...new Map([...old, ...page.items].map(item => [item.id, item])).values()])
          setNext(page.next)
          setStatus('ready')
        } catch (error) {
          if (!controller.signal.aborted) {
            if (error.code === 'moyu/cli-auth-required') player.cliError(error)
            setStatus('error')
          }
        } finally { job.current = null }
      }
      const toggle = () => {
        if (!expanded && !status) void load()
        setExpanded(!expanded)
      }
      return h('div', { className: 'dmy-thread' },
        h('button', { type: 'button', onClick: toggle, 'aria-expanded': expanded }, t(expanded ? 'hideReplies' : 'replies')),
        h('button', { type: 'button', onClick: () => setReply(!reply), 'aria-expanded': reply }, t('reply')),
        expanded && h('div', { className: 'dmy-subcomments' },
          ...items.map(item => h('p', { key: item.id }, h('strong', null, item.author?.nickname || t('anonymous')), ' · ', item.text)),
          status === 'loading' && h('small', null, t('loadingComments')),
          status === 'ready' && !items.length && h('small', null, t('noReplies')),
          (status === 'error' || next) && h('button', { disabled: status === 'loading', onClick: () => load(next) }, t(status === 'error' ? 'retry' : 'more'))),
        reply && h(Composer, { parent, clip, call, binding, sessionId, player, t, onClose: () => setReply(false) }))
    }
    return { Composer, Discussion, dictionaries: { zh, en } }
  },
})
