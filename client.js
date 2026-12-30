window.__ModuleLoader__.load({
  id: '@local/dsh-eupho-collector',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const ns = 'euphoCollector'
    const slot = 'plugins.bundle.config'

    // Package locale JSON is inventory metadata. The slot gets its live translator
    // from the client locale service, including its normal fallback to English.
    const copy = {
      account: ['账号', 'Account'], policy: ['同步范围', 'Scope'], sync: ['同步', 'Sync'], history: ['历史补传', 'History'],
      refresh: ['刷新状态', 'Refresh status'], loading: ['正在读取状态…', 'Loading status…'], working: ['正在处理…', 'Working…'],
      scanning: ['正在本机核对历史…', 'Checking local history…'], queuing: ['正在核对并入队…', 'Checking and queuing turns…'],
      off: ['未启用', 'Off'], active: ['采集中', 'Collecting'], paused: ['已暂停', 'Paused'], locked: ['已锁定：非专属环境', 'Locked: shared environment'],
      blocked: ['发送已锁定，请暂停后核对账号与实例。', 'Sending is blocked. Pause and check your account and instance.'],
      sending: ['自动发送', 'Automatic delivery'], stopped: ['停止发送', 'Delivery stopped'],
      authUnknown: ['无法核对登录', 'Sign-in unknown'], deliveryUnknown: ['发送状态待核对', 'Check delivery status'],
      authExpired: ['登录已失效，采集可能仍在继续。请先暂停，再用原账号重新登录。', 'Sign-in expired. Collection may still be running. Pause first, then sign in with the original account.'],
      legacyLogin: ['旧版登录', 'Legacy sign-in'],
      signedOut: ['未登录', 'Signed out'], signedIn: ['已登录', 'Signed in'], legacy: ['旧版绑定。请先暂停采集，再用原账号登录以使用网页管理。', 'Legacy binding. Pause collection and sign in with the original account to manage it here.'],
      instance: ['实例 ID', 'Instance ID'], user: ['用户 ID', 'User ID'], expires: ['登录到期时间', 'Sign-in expires'],
      url: ['Eupho 实例地址', 'Eupho instance URL'], probe: ['测试连接', 'Test connection'],
      probeHelp: ['仅填 HTTPS 地址，不含路径或账号。测试不会发送密码。', 'Use an HTTPS origin without a path or credentials. Testing never sends a password.'],
      reconnect: ['测试连接并准备重新登录', 'Test connection to sign in again'],
      next: ['下一步：核对同步', 'Next: review sync'],
      ready: ['范围已保存。开启前请核对目标和范围。', 'Scope saved. Check the destination and scope before enabling sync.'],
      pauseScan: ['已暂停。部分轮次可能已入队或送达，恢复后请重新预览。', 'Paused. Some turns may already be queued or delivered. Preview again after resuming.'],
      refreshFirst: ['当前为上次读取的状态，请先刷新。', 'Showing the last known status. Refresh before continuing.'],
      verified: ['已连接，请核对目标', 'Connected. Verify your destination'], edit: ['重新测试', 'Test again'],
      username: ['用户名', 'Username'], password: ['密码', 'Password'], login: ['登录并绑定', 'Sign in and bind'], relogin: ['重新登录', 'Sign in again'],
      trust: ['我信任此实例，将用本人账号登录。', 'I trust this instance and will sign in with my own account.'],
      credentials: ['密码经 DSH 主机转交上方实例。DSH 默认将登录凭据保存在本机文件中，当前操作系统用户可读，其他同权限进程也可能读取。', 'The DSH host forwards your password to the instance above. By default, DSH saves sign-in credentials in a local file readable by the current OS user. Other processes with the same permissions may also read it.'],
      bindHelp: ['登录不会开启同步。绑定后只能用同一实例和账号。', 'Signing in does not start sync. The binding is limited to this instance and account.'],
      loginDone: ['登录成功。同步仍关闭，请核对范围。', 'Signed in. Sync is still off. Review your scope.'],
      logout: ['退出登录', 'Sign out'], logoutNow: ['确认退出', 'Confirm sign-out'], cancel: ['取消', 'Cancel'],
      logoutHelp: ['停止采集并清除本机登录，尝试注销服务器登录。保留原绑定和队列，已上传内容不会撤回。', 'Stops collection, removes local credentials and attempts to revoke the server session. The binding, queue and previous uploads remain.'],
      logoutDone: ['本机已退出，绑定与队列保留。', 'Signed out locally. Binding and queue retained.'],
      unknown: ['本机已退出，未能确认服务器注销。', 'Signed out locally. Server revocation could not be confirmed.'],
      needPause: ['重新登录前请先暂停采集。', 'Pause collection before signing in again.'],
      attachments: ['附件', 'Attachments'], image: ['图片', 'Images'], audio: ['音频', 'Audio'], video: ['视频', 'Video'], file: ['其他文件', 'Other files'],
      limit: ['单个附件上限（1–512 MiB）', 'Per-file limit (1–512 MiB)'], placeholders: ['仅保留占位', 'Placeholders only'],
      attachmentHelp: ['未选、超限或不可用的附件只留占位。普通文件按扩展名分类。', 'Unselected, oversized or unavailable files leave a placeholder. Generic files are classified by extension.'],
      projects: ['排除项目（显示名）', 'Exclude project names'], sessions: ['排除会话（ID）', 'Exclude session IDs'],
      excludeHelp: ['每行一项，精确匹配；同名项目一起排除。改名后请核对。留空不排除。', 'One exact entry per line. Matching project names are all excluded. Check after renaming. Blank means no exclusions.'],
      newPolicy: ['首次启用前请先保存范围，即使不上传附件。', 'Save your scope before enabling, even if you choose no attachments.'],
      save: ['保存范围', 'Save scope'], saveNone: ['保存范围，不传附件', 'Save without attachments'], discard: ['放弃草稿', 'Discard draft'],
      saveLive: ['我确认立即应用更改。放宽范围可能发送之前搁置的队列。', 'Apply immediately. Broadening the scope may release previously held uploads.'],
      changed: ['范围有未保存的更改。离开插件页会丢失草稿。', 'Unsaved scope changes. Leaving this plugin page discards your draft.'],
      conflict: ['已保存范围在别处发生变化。草稿已保留，请先核对。', 'Saved scope changed elsewhere. Your draft is intact. Review the new settings first.'],
      keep: ['已核对，继续编辑草稿', 'Reviewed, keep editing my draft'], saved: ['已保存的范围', 'Saved scope'], none: ['无', 'None'],
      policyDone: ['范围已保存。', 'Scope saved.'], pendingPolicy: ['请先保存或放弃范围草稿。', 'Save or discard your scope draft first.'],
      enable: ['开启同步', 'Enable sync'], pause: ['暂停采集', 'Pause collection'], resume: ['恢复同步', 'Resume sync'], retry: ['重试临时失败项', 'Retry temporary failures'],
      enableDone: ['已开启同步。', 'Sync enabled.'], resumeDone: ['已恢复同步。', 'Sync resumed.'], pauseDone: ['已暂停，无法撤回在途或已上传的内容。', 'Paused. In-flight and completed uploads cannot be recalled.'],
      retryDone: ['已请求重试，请刷新状态查看进度。', 'Retry requested. Refresh status to check progress.'],
      exclusive: ['我确认系统账号、DSH 主目录、配置、历史和网页入口始终由我一人专用，并同意上传。', 'I confirm that the OS account, DSH home, profile, history and web access have always been mine alone. I consent to upload.'],
      scope: ['上传所有未排除主会话的新轮次，包括可见正文、标题、项目名、模型和所选附件。内容不自动脱敏。', 'Uploads new turns from all non-excluded main sessions, including visible text, titles, project names, models and selected attachments. No automatic redaction.'],
      risk: ['上传原件不代表 Eupho 已处理。本插件不能撤回已发送内容。', 'Uploading originals does not mean Eupho has processed them. This plugin cannot recall sent data.'],
      resumeHelp: ['恢复后会继续发送符合范围的旧队列，不自动补传暂停期间的对话。', 'Resuming releases eligible queued turns. It does not backfill conversations from the pause.'],
      pauseHelp: ['暂停会停止新增采集和后续发送，保留队列；在途请求仍可能送达。', 'Pausing stops new collection and further sends, keeping the queue. In-flight requests may still arrive.'],
      queue: ['发送队列（轮次）', 'Delivery queue (turns)'], pending: ['待发送', 'Pending'], sent: ['已上传', 'Uploaded'], held: ['其中搁置', 'Of which held'], failed: ['失败', 'Failed'],
      localErrors: ['本次运行本机错误：{count}', 'Local errors this run: {count}'], lastError: ['最近错误：{reason}', 'Last error: {reason}'],
      noQueue: ['队列未打开，数量暂不可用。', 'The queue is closed. Counts are unavailable.'],
      retryHelp: ['仅重试临时失败的待发送轮次，不重发永久失败项或策略搁置项。', 'Retries only temporarily failed pending turns, not permanent failures or turns held by policy.'],
      needActive: ['仅在已登录并开启同步时可补传。', 'History requires sign-in and active sync.'],
      range: ['按日期', 'Date range'], single: ['单会话全部', 'Entire session'], start: ['开始日期', 'Start date'], end: ['结束日期（含）', 'End date (inclusive)'],
      zone: ['按本地时间（{zone}）选择完整轮次。', 'Complete turns in your local time zone ({zone}).'], optionalId: ['指定会话 ID（可选）', 'Session ID (optional)'], sessionId: ['会话 ID', 'Session ID'],
      preview: ['预览补传', 'Preview history'], previewHelp: ['只在本机筛选，不上传、不显示正文。补传遵循已保存范围。', 'Preview filters locally without uploading or displaying messages. Saved scope applies.'],
      review: ['核对补传内容', 'Review upload'], queued: ['已完成本机入队核对，不代表已送达。请刷新队列查看进度。', 'Local queue check complete. Delivery is not confirmed. Refresh the queue to check progress.'],
      interval: ['UTC 范围（含起点，不含终点）', 'UTC interval (end excluded)'], ids: ['将补传的会话 ID', 'Session IDs to upload'], queuedIds: ['本次匹配的会话 ID', 'Matched session IDs'],
      sessionCount: ['会话', 'Sessions'], turns: ['轮次', 'Turns'], bytes: ['预计附件字节数', 'Est. attachment bytes'], unavailable: ['占位附件', 'Placeholders'], duplicate: ['已去重轮次', 'Duplicate turns'], unreadable: ['不可读会话', 'Unreadable sessions'], changedOrSkipped: ['变化或跳过', 'Changed or skipped'],
      missing: ['部分附件仅保留占位，或有会话无法读取。预览不读取附件内容，实际可上传数量可能更少。', 'Some files are placeholders or sessions could not be read. Preview does not read file contents; fewer files may upload.'],
      empty: ['没有可补传的新轮次。请核对范围、会话 ID 或排除项。', 'No new turns to upload. Check the range, session ID or exclusions.'],
      confirmHelp: ['仅本次预览有效，最多 5 分钟。确认后符合条件的轮次会入队并自动发送。', 'Only this preview is valid, for up to 5 minutes. Confirmation queues eligible turns for automatic delivery.'],
      agree: ['已核对目标和会话清单，同意补传且知晓无法撤回。', 'I checked the destination and session list and agree to this irreversible upload.'],
      confirm: ['确认补传 {count} 轮', 'Confirm upload of {count} turns'], expired: ['预览已过期，请重新预览。', 'Preview expired. Preview again.'],
      uncertain: ['操作可能已部分完成。请刷新状态，补传前需重新预览。', 'The operation may have partially completed. Refresh status and preview again before uploading history.'],
      'insecure': ['请通过 HTTPS 或本机回环地址打开 DSH。', 'Open DSH over HTTPS or a loopback address.'],
      'invalid-input': ['请检查输入，确认必填项已填写。', 'Check your input and complete all required fields.'],
      'invalid-range': ['请选择有效的开始和结束日期，结束日期不得早于开始。', 'Choose valid dates. The end cannot precede the start.'],
      'invalid-limit': ['单个附件上限须为 1 到 512 的整数。', 'Enter a whole number from 1 to 512 MiB.'],
      'invalid-list': ['每行请填写一个完整名称或 ID，不含首尾空白或控制字符。', 'Use one complete name or ID per line without surrounding whitespace or control characters.'],
      'instance-mismatch': ['实例不匹配或不兼容，请核对原地址和实例 ID。', 'Incompatible or different instance. Check the original URL and instance ID.'],
      'account-mismatch': ['账号与原绑定不符，请用原账号登录。', 'Account mismatch. Sign in with the originally bound account.'],
      'expected-https-origin': ['请只填 HTTPS 站点地址，例如 https://eupho.example.org。', 'Enter an HTTPS origin only, such as https://eupho.example.org.'],
      'network-error': ['连接失败或超时。请检查网络和实例地址。', 'Connection failed or timed out. Check your network and instance URL.'],
      'http-401': ['身份验证失败，请检查用户名和密码或重新登录。', 'Authentication failed. Check your username and password or sign in again.'],
      forbidden: ['仅允许 DSH 所有者通过 HTTPS 同源访问。反向代理须保留 Host、Origin 和 Sec-Fetch-Site。', 'Only the DSH owner can use same-origin HTTPS. Reverse proxies must preserve Host, Origin and Sec-Fetch-Site.'],
      'http-403': ['无权操作，请确认本人权限及连接方式。', 'Access denied. Check your permissions and connection.'],
      'http-409': ['服务器拒绝了冲突的上传。', 'The server rejected a conflicting upload.'],
      'http-413': ['上传内容超出服务器大小限制。', 'Upload exceeds the server size limit.'],
      'http-422': ['服务器未接受此上传内容。', 'The server could not accept this upload.'],
      'http-429': ['请求过于频繁，请稍后重试。', 'Too many requests. Try again later.'],
      'invalid-binding': ['本机绑定不可读或不一致，请检查原绑定；不要更换账号或复用队列。', 'Local binding missing or invalid. Check the original binding; do not switch accounts or reuse this queue.'],
      'local-error': ['DSH 主机未完成操作，请检查本地存储和权限。', 'DSH could not complete the operation. Check local storage and permissions.'],
      'credentials-unavailable': ['DSH 凭据存储不可用，请检查主机权限。', 'DSH credential storage unavailable. Check host permissions.'],
      'login-required': ['请先登录本人 Eupho 账号。', 'Sign in with your own Eupho account first.'],
      'stale-state': ['状态已变化，请刷新并重新核对。', 'State has changed. Refresh and review before continuing.'],
      busy: ['有任务进行中，请稍后刷新。', 'Another operation is running. Refresh shortly.'],
      'shared-profile': ['检测到非本人输入。已停止采集，请改用全新的单人专用环境。', 'Another user’s input was detected. Collection is locked. Use a fresh, dedicated environment.'],
      'invalid-preview': ['预览已变化、过期或用过，请重新预览。', 'Preview changed, expired or already used. Preview again.'],
      'pause-first': ['请先暂停采集。', 'Pause collection first.'],
      'invalid-response': ['响应无效，请核对服务和版本，刷新状态后再试。', 'Invalid response. Check the service and version, then refresh status.'],
      fallback: ['操作未完成，请检查连接和登录状态后重试。', 'Operation unsuccessful. Check the connection and sign-in status, then retry.'],
    }

    const kinds = ['image', 'audio', 'video', 'file']
    const states = { '未启用': 'off', '采集中': 'active', '已暂停': 'paused', '已锁定：非专属 profile': 'locked' }
    const count = n => Number.isSafeInteger(n) && n >= 0
    const text = s => typeof s === 'string' && s.length > 0 && s.length <= 1024 && !/[\x00-\x1f\x7f]/.test(s)
    const list = a => Array.isArray(a) && a.every(text)
    const matches = (a, b) => a && b && a.instanceId === b.instanceId && a.userId === b.userId
    const identity = a => a && text(a.instanceId) && Number.isSafeInteger(a.userId) && a.userId > 0
    const metrics = ['sessions', 'turns', 'attachments', 'bytes', 'unavailable', 'duplicate', 'unreadable']

    function secure({ protocol, hostname }, isSecure) {
      return isSecure && (protocol === 'https:' || (protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(hostname)))
    }

    // Check the literal input before URL canonicalization can silently discard
    // credentials, a path like /.., backslashes or whitespace.
    function origin(value) {
      if (typeof value !== 'string' || !/^https:\/\/[^/@?#\\\s]+\/?$/i.test(value)) return null
      try {
        const url = new URL(value)
        if (url.protocol === 'https:' && url.href === url.origin + '/') return url.origin
      } catch {}
      return null
    }

    function validStatus(s) {
      return s && Object.hasOwn(states, s.state) && text(s.revision) &&
        (s.login === null || (identity(s.login) && origin(s.login.url) && typeof s.login.authenticated === 'boolean')) &&
        (!s.binding || (identity(s.binding) && (!s.login || matches(s.binding, s.login)))) &&
        (typeof s.media === 'string' || (Array.isArray(s.media) && s.media.every(k => kinds.includes(k)))) &&
        list(s.excludedSessions) && list(s.excludedProjects) && Number.isFinite(s.maxMiB) &&
        (s.queue == null || typeof s.queue === 'string' || ['pending', 'sent', 'held', 'failed'].every(k => count(s.queue[k])))
    }

    function statusLabels(s) {
      const active = s?.state === '采集中'
      const locked = s?.state === '已锁定：非专属 profile'
      const authUnknown = s?.credentialError === 'credentials-unavailable'
      const expired = active && !authUnknown && !s.login?.legacy && !s.login?.authenticated
      const loginLabel = authUnknown ? 'authUnknown' : s?.login?.legacy ? 'legacyLogin' : s?.login?.authenticated ? 'signedIn' : 'signedOut'
      const deliveryLabel = !active || s.queue?.blocked ? 'stopped' : authUnknown || expired ? 'deliveryUnknown' : 'sending'
      return { active, locked, authUnknown, expired, loginLabel, deliveryLabel }
    }

    function scopeOf(s) {
      return { media: Array.isArray(s.media) ? s.media : [], maxMiB: String(s.maxMiB),
        excludedProjects: s.excludedProjects.join('\n'), excludedSessions: s.excludedSessions.join('\n') }
    }
    function scopeKey(s) { return JSON.stringify([Array.isArray(s.media), scopeOf(s)]) }
    function exactLines(value) {
      const lines = value.split('\n').filter(Boolean)
      if (!list(lines) || lines.some(line => line !== line.trim())) throw Error('invalid-list')
      return [...new Set(lines)]
    }
    function policyOf(draft) {
      const maxMiB = Number(draft.maxMiB)
      if (!/^\d+$/.test(draft.maxMiB) || maxMiB < 1 || maxMiB > 512) throw Error('invalid-limit')
      return { media: draft.media, maxMiB, excludedSessions: exactLines(draft.excludedSessions),
        excludedProjects: exactLines(draft.excludedProjects) }
    }

    function localDay(day, next = false) {
      const date = new Date(`${day}T00:00:00`)
      const [year, month, d] = day.split('-').map(Number)
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== d) {
        throw Error('invalid-range')
      }
      // Advance one civil day, not 24 hours, including at a DST transition.
      if (next) date.setHours(24, 0, 0, 0)
      if (date.getFullYear() > 9999) throw Error('invalid-range')
      return date.toISOString()
    }
    function rangeOf({ single, start, end, session }) {
      if ((single || session) && (!text(session) || session.trim() !== session)) throw Error('invalid-input')
      if (single) return { session }
      const from = localDay(start), to = localDay(end, true)
      if (from >= to) throw Error('invalid-range')
      return session ? { from, to, session } : { from, to }
    }

    function checkScan(result, range, status, confirmed) {
      if (!result || !metrics.every(k => count(result[k])) || !list(result.sessionIds) ||
        result.sessionIds.length !== result.sessions || new Set(result.sessionIds).size !== result.sessions ||
        result.turns < result.sessions || Boolean(result.turns) !== Boolean(result.sessions) ||
        !text(result.from) || !text(result.toExclusive) || !(Date.parse(result.from) < Date.parse(result.toExclusive)) ||
        (range.from && (result.from !== range.from || result.toExclusive !== range.to)) ||
        (range.session && result.sessionIds.some(id => id !== range.session))) throw Error('invalid-response')
      if (confirmed) {
        if (!count(result.changedOrSkipped)) throw Error('invalid-response')
      } else if (result.turns && (!text(result.code) || result.code.length > 64 || !matches(result.destination, status.login) ||
        !matches(result.destination, status.binding))) throw Error('invalid-preview')
    }

    // Never display arbitrary server diagnostics or echo rejected input.
    function errorKey(code) {
      if (code === 'invalid-url') return 'expected-https-origin'
      if (['invalid-login-response', 'receipt-mismatch', 'response-too-large'].includes(code)) return 'invalid-response'
      if (typeof code === 'string' && /^http-5\d\d$/.test(code)) return 'network-error'
      return typeof code === 'string' && Object.hasOwn(copy, code) &&
        (code.includes('-') || ['busy', 'forbidden', 'insecure'].includes(code)) ? code : 'fallback'
    }

    function request(action, payload, revision, signal) {
      if (!secure(window.location, window.isSecureContext)) throw Error('insecure')
      const data = { action, ...payload }
      if (action !== 'status' && action !== 'probe') {
        if (!text(revision)) throw Error('stale-state')
        data.revision = revision
      }
      return fetch('api/eupho-collector/control', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
        headers: { 'content-type': 'application/json', 'x-eupho-client': 'settings-v1' }, body: JSON.stringify(data),
      }).then(async response => {
        const body = await response.json().catch(() => null)
        if (body?.error) throw Error(errorKey(body.error))
        if (!response.ok) throw Error(errorKey(`http-${response.status}`))
        if (!body?.result || typeof body.result !== 'object') throw Error('invalid-response')
        return body.result
      }, () => { throw Error('network-error') })
    }

    const css = `
      .eupho-settings { container: eupho / inline-size; min-width:0; font-size:14px; line-height:1.5;
        color:var(--dsw-alias-label-primary); overflow-wrap:anywhere; }
      .eupho-settings * { box-sizing:border-box; min-width:0; }
      .eupho-settings :is(h4,p,dl,dd) { margin:0; }
      .eupho-settings h4 { font-size:15px; font-weight:500; }
      .eupho-settings .ec-box { border:0.5px solid var(--dsw-alias-settings-card-stroke); border-radius:14px;
        background:var(--dsw-alias-settings-card-fill); }
      .eupho-settings .ec-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
      .eupho-settings .ec-head { padding:12px 16px; justify-content:space-between; }
      .eupho-settings .ec-stack { display:flex; flex-direction:column; gap:12px; }
      .eupho-settings .ec-body { padding:16px; }
      .eupho-settings .ec-grid { display:grid; gap:12px; grid-template-columns:repeat(2,minmax(0,1fr)); }
      .eupho-settings .ec-label { display:grid; gap:5px; font-size:13px; }
      .eupho-settings .ec-note, .eupho-settings dt { color:var(--dsw-alias-label-secondary); font-size:13px; line-height:20px; }
      .eupho-settings .ec-error { color:var(--dsw-alias-state-error-primary); }
      .eupho-settings .ec-good { color:var(--dsw-alias-state-success-primary); }
      .eupho-settings .ec-hint { border-radius:10px; padding:10px 12px; background:var(--dsw-alias-bg-module-platform); }
      .eupho-settings .ec-warning { padding:10px 12px; border-radius:10px; background:var(--dsw-alias-state-warn-tertiary); }
      .eupho-settings .ec-facts { display:grid; grid-template-columns:auto 1fr; gap:4px 12px; font-size:13px; }
      .eupho-settings .ec-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px 12px; }
      .eupho-settings .ec-metrics dd { font-size:17px; font-weight:500; font-variant-numeric:tabular-nums; }
      .eupho-settings .ec-ids { max-height:10em; overflow:auto; margin:6px 0 0; padding:0; list-style:none; }
      .eupho-settings .ec-ids li { padding:3px 0; }
      .eupho-settings code { font:13px/1.5 ui-monospace, monospace; white-space:pre-wrap; user-select:text; }
      .eupho-settings button { cursor:pointer; border:0.5px solid var(--dsw-alias-border-l4); padding:6px 13px;
        border-radius:10px; font:inherit; font-size:13px; min-height:34px; color:inherit; background:transparent; }
      .eupho-settings button.ec-primary { background:var(--dsw-alias-label-primary); color:var(--dsw-alias-label-primary-foreground); }
      .eupho-settings .ec-nav { display:grid; gap:4px; padding:4px; grid-template-columns:repeat(4,minmax(0,1fr));
        border-block:0.5px solid var(--dsw-alias-border-l2); }
      .eupho-settings button[aria-pressed] { padding:6px; color:var(--dsw-alias-label-secondary); border-color:transparent; }
      .eupho-settings button[aria-pressed=true] { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-interactive-bg-active); font-weight:500; }
      .eupho-settings :is(input:not([type=checkbox]),textarea) { display:block; width:100%; min-height:40px; border-radius:9px;
        border:0.5px solid var(--dsw-alias-border-l4); padding:8px 12px; font:inherit; background:var(--dsw-alias-bg-layer-3); color:inherit; }
      .eupho-settings textarea { resize:vertical; }
      .eupho-settings .ec-check { display:flex; align-items:flex-start; cursor:pointer; gap:8px; font-size:14px; padding:5px 0; }
      .eupho-settings input[type=checkbox] { margin:2px 0; width:17px; height:17px; flex:none; accent-color:var(--dsw-alias-brand-primary); }
      .eupho-settings .ec-media { gap:8px 20px; }
      .eupho-settings :focus-visible { outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:2px; }
      .eupho-settings :disabled { cursor:not-allowed; opacity:.55; }
      @media (hover:hover) {
        .eupho-settings button:not(.ec-primary):not(:disabled):hover { background:var(--dsw-alias-interactive-bg-hover); }
        .eupho-settings button.ec-primary:not(:disabled):hover { opacity:.88; }
      }
      @media (pointer:coarse) {
        .eupho-settings :is(input:not([type=checkbox]),textarea) { font-size:16px; }
        .eupho-settings button { min-height:44px; }
        .eupho-settings .ec-check { padding:10px 0; }
      }
      @container eupho (max-width:520px) {
        .eupho-settings .ec-head, .eupho-settings .ec-body { padding:12px; }
        .eupho-settings .ec-grid { grid-template-columns:minmax(0,1fr); }
        .eupho-settings .ec-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); }
        .eupho-settings .ec-facts { grid-template-columns:minmax(0,1fr); }
        .eupho-settings .ec-facts dt:not(:first-child) { margin-top:4px; }
        .eupho-settings button[aria-pressed] { padding-inline:2px; }
      }
      @container eupho (max-width:310px) { .eupho-settings .ec-nav { grid-template-columns:repeat(2,minmax(0,1fr)); } }
    `

    const div = (className, ...children) => h('div', { className }, ...children)
    const row = (...children) => div('ec-row', ...children)
    const stack = (...children) => div('ec-stack', ...children)
    const note = value => h('p', { className: 'ec-note' }, value)
    const warn = value => div('ec-warning', value)
    const label = (title, options, tag = 'input') => h('label', { className: 'ec-label' }, title,
      h(tag, { autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', ...options }))
    const check = (title, checked, set, disabled, key) => h('label', { className: 'ec-check', key },
      h('input', { type: 'checkbox', checked, disabled, onChange: event => set(event.target.checked) }), title)
    const button = (title, onClick, disabled, primary = false) => h('button', {
      type: 'button', disabled, onClick, className: primary ? 'ec-primary' : undefined,
    }, title)
    const toggle = (key, title, selected, onClick, disabled) => h('button', {
      key, type: 'button', 'aria-pressed': selected, onClick, disabled,
    }, title)
    const facts = entries => h('dl', { className: 'ec-facts' }, entries.filter(Boolean).flatMap(([title, value]) =>
      [h('dt', { key: title }, title), h('dd', { key: title + ':' }, h('code', { dir: 'auto' }, value))]))
    const destination = (t, info, url = info.url) => facts([
      url && [t('url'), url], [t('instance'), info.instanceId], info.userId && [t('user'), info.userId],
      info.expiresAt && [t('expires'), new Date(info.expiresAt).toLocaleString()],
    ])
    const counts = (t, keys, values) => div('ec-metrics', ...keys.map(k => h('dl', { key: k },
      h('dt', null, t(k === 'sessions' ? 'sessionCount' : k)), h('dd', null, values[k]))))
    const summary = (t, s) => facts([
      [t('attachments'), Array.isArray(s.media) ? (s.media.map(k => t(k)).join(' / ') || t('placeholders')) : t('newPolicy')],
      [t('limit'), s.maxMiB], [t('projects'), s.excludedProjects.join('\n') || t('none')],
      [t('sessions'), s.excludedSessions.join('\n') || t('none')],
    ])

    function Account({ t, s, active, locked, busy, run, clear, addressDraft, setAddressDraft }) {
      const bound = s.login
      const address = bound?.url ?? addressDraft
      const [rejected, setRejected] = useState(false)
      const [target, setTarget] = useState(null)
      const [username, setUsername] = useState('')
      const [trusted, setTrusted] = useState(false)
      const [signOut, setSignOut] = useState(false)
      const password = useRef(null)
      const [attempt, setAttempt] = useState(0)
      const url = origin(address)
      const showLogin = !locked && !active && !signOut
      function probe() {
        run('probe', () => ({ url }), result => {
          if (origin(result.url) !== url || !text(result.instanceId) || (bound && bound.instanceId !== result.instanceId)) {
            throw Error('instance-mismatch')
          }
          setTarget({ url, instanceId: result.instanceId })
        })
      }
      function login() {
        if (!showLogin || !trusted || !target || target.url !== url) return
        // The input is uncontrolled and remounted on every attempt. No form
        // submit, autofill event or connection test can trigger sign-in.
        run('login', () => {
          if (!username.trim() || !password.current?.value) throw Error('invalid-input')
          setAttempt(n => n + 1)
          setTrusted(false)
          return { ...target, username: username.trim(), password: password.current.value }
        })
      }
      const canLogout = bound && !bound.legacy && (bound.authenticated || bound.expiresAt)
      return stack(
        bound && !target && destination(t, bound),
        bound?.legacy && note(t('legacy')),
        canLogout && !target && (signOut ? stack(warn(t('logoutHelp')), row(
          button(t('cancel'), () => setSignOut(false), busy),
          button(t('logoutNow'), () => run('logout'), busy)))
          : row(button(t('logout'), () => { clear(); setSignOut(true) }, busy))),
        active && !signOut && note(t('needPause')),
        showLogin && !target && stack(
          !bound && label(t('url'), { type: 'url', dir: 'ltr', placeholder: 'https://eupho.example.org', maxLength: 2048,
            value: address, disabled: busy, onChange: e => {
              clear()
              // Never retain or echo pasted URL credentials, queries or fragments.
              const reject = /[@?#]/.test(e.target.value)
              setRejected(reject)
              setAddressDraft(reject ? '' : e.target.value)
            } }),
          note(t('probeHelp')),
          (rejected || (address && !url)) && h('span', { className: 'ec-error' }, t('expected-https-origin')),
          row(button(t(bound ? 'reconnect' : 'probe'), probe, busy || !url, !bound?.authenticated))),
        showLogin && target && stack(
          row(h('h4', null, t('verified')), button(t('edit'), () => { clear(); setTarget(null); setTrusted(false) }, busy)),
          destination(t, target), note(t('credentials')),
          div('ec-grid', label(t('username'), { autoComplete: 'username', maxLength: 128, value: username,
            onChange: e => setUsername(e.target.value), disabled: busy }),
          label(t('password'), { key: attempt, type: 'password', autoComplete: 'current-password', ref: password, disabled: busy })),
          check(t('trust'), trusted, setTrusted, busy),
          row(button(t(bound ? 'relogin' : 'login'), login, busy || !trusted || !username.trim(), true), note(t('bindHelp')))))
    }

    function Policy({ t, s, busy, active, draft, setDraft, run, clear, go }) {
      const [approved, setApproved] = useState(false)
      const value = draft?.value ?? scopeOf(s)
      const conflict = draft && draft.base !== scopeKey(s)
      const unchosen = !Array.isArray(s.media)
      const changed = draft || unchosen
      const edit = patch => {
        clear()
        setApproved(false)
        setDraft({ base: draft?.base ?? scopeKey(s), value: { ...value, ...patch } })
      }
      const field = (key, name) => label(t(name), { rows: 3, value: value[key], disabled: busy,
        onChange: e => edit({ [key]: e.target.value }) }, 'textarea')
      return stack(
        unchosen && note(t('newPolicy')),
        conflict && div('ec-warning ec-stack', t('conflict'), summary(t, s), row(button(t('keep'), () => {
          setApproved(false); setDraft({ value, base: scopeKey(s) })
        }, busy))),
        div('ec-grid', div('', h('h4', null, t('attachments')),
          div('ec-row ec-media', ...kinds.map(k => check(t(k), value.media.includes(k), on =>
            edit({ media: on ? [...value.media, k] : value.media.filter(v => v !== k) }), busy, k)))),
        label(t('limit'), { inputMode: 'numeric', value: value.maxMiB, disabled: busy,
          onChange: e => edit({ maxMiB: e.target.value }) })),
        note(t('attachmentHelp')),
        div('ec-grid', field('excludedProjects', 'projects'), field('excludedSessions', 'sessions')),
        note(t('excludeHelp')),
        active && changed && !conflict && check(t('saveLive'), approved, setApproved, busy),
        !changed && !active ? row(button(t('next'), () => go('sync'), busy, true), note(t('ready')))
          : row(button(t(value.media.length ? 'save' : 'saveNone'), () => run('policy', () => policyOf(value)),
            busy || !changed || conflict || (active && !approved), true),
          draft && button(t('discard'), () => { clear(); setApproved(false); setDraft(null) }, busy)))
    }

    function Sync({ t, s, active, busy, draft, run, go }) {
      const [approved, setApproved] = useState(false)
      const queue = s.queue && typeof s.queue === 'object' ? s.queue : null
      const needsLogin = !s.login?.authenticated
      const needsPolicy = draft || !Array.isArray(s.media)
      const action = s.binding ? 'resume' : 'enable'
      return stack(
        queue && stack(h('h4', null, t('queue')), counts(t, ['sent', 'pending', 'held', 'failed'], queue),
          queue.lastError && warn(t('lastError', { reason: t(errorKey(queue.lastError)) }))),
        !queue && s.binding && note(t('noQueue')),
        s.localErrors > 0 && warn(t('localErrors', { count: s.localErrors })),
        active && note(t('pauseHelp')),
        needsLogin ? row(note(t('login-required')), button(t('account'), () => go('account'), busy))
          : needsPolicy ? row(note(t(draft ? 'pendingPolicy' : 'newPolicy')), button(t('policy'), () => go('policy'), busy))
            : stack(destination(t, s.login),
              active ? h('details', null, h('summary', null, t('saved')), summary(t, s)) : summary(t, s),
              note(t('scope')), note(t('risk')),
              !active && stack(s.binding && note(t('resumeHelp')), check(t('exclusive'), approved, setApproved, busy),
                row(button(t(action), () => {
                  if (approved) run(action, () => action === 'enable' ? { exclusive: true } : {})
                }, busy || !approved, true))),
              active && queue && !queue.blocked && stack(
                row(button(t('retry'), () => run('retry'), busy || queue.pending <= queue.held)), note(t('retryHelp')))))
    }

    function History({ t, s, active, busy, draft, run, go, clear, range, setRange }) {
      const [report, setReport] = useState(null)
      const [agreed, setAgreed] = useState(false)
      const [expired, setExpired] = useState(false)
      useEffect(() => {
        if (!report?.expires) return
        const timer = setTimeout(() => setExpired(true), Math.max(0, report.expires - Date.now()))
        return () => clearTimeout(timer)
      }, [report])
      if (draft) return row(note(t('pendingPolicy')), button(t('policy'), () => go('policy'), busy))
      if (!active || !s.login?.authenticated || s.queue?.blocked) return row(note(t('needActive')),
        button(t('sync'), () => go('sync'), busy))

      function invalidate() {
        setReport(null)
        setAgreed(false)
        setExpired(false)
      }
      function edit(patch) {
        clear(); invalidate(); setRange({ ...range, ...patch })
      }
      function preview() {
        invalidate()
        let query
        run('preview', () => (query = rangeOf(range)), result => {
          checkScan(result, query, s, false)
          setReport({ result, query, expires: result.code ? Date.now() + 300000 : null })
        })
      }
      function confirm() {
        if (!agreed || !report?.result.code || !report.expires || busy) return
        if (Date.now() >= report.expires) { setExpired(true); return }
        invalidate()
        run('confirm', () => ({ code: report.result.code }), result => {
          checkScan(result, report.query, s, true)
          setReport({ result, confirmed: true })
        })
      }
      const result = report?.result
      const confirmed = report?.confirmed
      const date = key => label(t(key), { type: 'date', value: range[key], disabled: busy,
        onChange: e => edit({ [key]: e.target.value }) })
      return stack(
        row(...['range', 'single'].map((k, i) => toggle(k, t(k), range.single === Boolean(i),
          () => edit({ single: Boolean(i) }), busy))),
        !range.single && div('ec-grid', date('start'), date('end')),
        !range.single && note(t('zone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })),
        label(t(range.single ? 'sessionId' : 'optionalId'), { value: range.session, dir: 'ltr', maxLength: 256,
          onChange: e => edit({ session: e.target.value }), disabled: busy }),
        row(button(t('preview'), preview, busy || (range.single ? !range.session : !range.start || !range.end), !result),
          note(t('previewHelp'))),
        result && div('ec-hint ec-stack',
          h('h4', { role: 'status' }, t(confirmed ? 'queued' : result.turns ? 'review' : 'empty')),
          result.turns > 0 && destination(t, confirmed ? s.login : result.destination, s.login.url),
          facts([[t('interval'), `${result.from} → ${result.toExclusive}`]]),
          counts(t, confirmed ? [...metrics, 'changedOrSkipped'] : metrics, result),
          (result.unavailable > 0 || result.unreadable > 0) && warn(t('missing')),
          result.sessions > 0 && div('', h('h4', null, t(confirmed ? 'queuedIds' : 'ids')),
            h('ul', { className: 'ec-ids', tabIndex: 0 }, result.sessionIds.map(id => h('li', { key: id }, h('code', { dir: 'ltr' }, id))))),
          !confirmed && result.turns > 0 && (expired ? h('p', { role: 'alert' }, t('expired')) : stack(
            note(t('confirmHelp')), note(t('risk')), check(t('agree'), agreed, setAgreed, busy),
            row(button(t('confirm', { count: result.turns }), confirm, busy || !agreed, true),
              button(t('cancel'), invalidate, busy)))))
      )
    }

    const panes = { account: Account, policy: Policy, sync: Sync, history: History }
    function Settings({ t }) {
      const [s, setStatus] = useState(null)
      const [tab, setTab] = useState(null)
      const [draft, setDraft] = useState(null)
      const [addressDraft, setAddressDraft] = useState('')
      const [stale, setStale] = useState(false)
      const [range, setRange] = useState({ start: '', end: '', session: '', single: false })
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(null)
      const [epoch, setEpoch] = useState(0)
      const current = useRef(null)
      const clear = () => setNotice(null)
      const go = key => { if (tab !== key) { clear(); setTab(key) } }
      const scanning = busy === 'preview' || busy === 'confirm'
      const { active, locked, authUnknown, expired, loginLabel, deliveryLabel } = statusLabels(s)

      function run(action, payload = () => ({}), done) {
        // A pause is allowed to supersede even a long-running local scan. The
        // Host also checks revision; aborting fetch alone cannot stop uploads.
        if (current.current) {
          if (action !== 'pause' || !scanning) return
          current.current.abort()
        }
        const controller = new AbortController()
        current.current = controller
        setBusy(action)
        clear()
        const scan = action === 'preview' || action === 'confirm'
        const timeout = setTimeout(() => controller.abort(), scan ? 600000 : 150000)
        const valid = () => current.current === controller
        let task
        try { task = request(action, payload(), s?.revision, controller.signal) }
        catch (error) { task = Promise.reject(error) }
        task.then(result => {
          if (!valid()) return
          if (controller.signal.aborted) throw Error('network-error')
          if (done) { done(result); return }
          if (!validStatus(result)) throw Error('invalid-response')
          setStatus(result)
          setStale(false)
          // Invalidate any trust checkbox, password field and one-shot preview
          // on refresh or mutation, but retain drafts outside the keyed pane.
          setEpoch(n => n + 1)
          if (action === 'policy') setDraft(null)
          if (action === 'login') { setAddressDraft(''); setTab('policy') }
          else if (action === 'logout' || states[result.state] === 'locked') setTab('account')
          else if (action === 'policy' || action === 'pause') setTab('sync')
          else if (!tab) setTab(!result.login?.authenticated ? 'account' : !Array.isArray(result.media) ? 'policy' : 'sync')
          if (action === 'logout' && result.revocation === 'unknown') setNotice({ key: 'unknown' })
          else if (action === 'pause' && scanning) setNotice({ key: 'pauseScan' })
          else if (action !== 'status') setNotice({ key: `${action}Done` })
        }).catch(error => {
          if (!valid()) return
          const key = controller.signal.aborted ? 'network-error' : errorKey(error.message)
          const uncertain = !['status', 'probe', 'preview'].includes(action) &&
            (['network-error', 'invalid-response', 'local-error'].includes(key) ||
             (action === 'confirm' && !['invalid-preview', 'stale-state', 'busy'].includes(key)))
          setNotice({ key, error: true, uncertain })
          if (uncertain || action === 'status' || ['stale-state', 'shared-profile', 'pause-first', 'login-required'].includes(key)) {
            setStale(true)
            setEpoch(n => n + 1)
          }
        }).finally(() => {
          clearTimeout(timeout)
          if (valid()) { current.current = null; setBusy(null) }
        })
      }
      useEffect(() => {
        run('status')
        return () => { current.current?.abort(); current.current = null }
      }, [])

      const feedback = busy ? note(t(scanning ? (busy === 'preview' ? 'scanning' : 'queuing') : busy === 'status' ? 'loading' : 'working'))
        : notice && h('div', { role: notice.error ? 'alert' : 'status', className: notice.error ? 'ec-error' : 'ec-note' },
          t(notice.key), notice.uncertain && ` ${t('uncertain')}`)
      const controls = row(button(t('refresh'), () => run('status'), Boolean(busy)),
        active && button(t('pause'), () => run('pause'), Boolean(busy) && !scanning))
      return div('eupho-settings', h('style', null, css), div('ec-box',
        div('ec-row ec-head', s && row(
          h('h4', { className: deliveryLabel === 'sending' ? 'ec-good' : undefined }, t(states[s.state])),
          note(t(loginLabel)), note(t(deliveryLabel))), controls),
        s && div('ec-nav', ...Object.keys(panes).map(k => toggle(k, t(k), tab === k, () => go(k), Boolean(busy) || stale ||
          (locked && k !== 'account' && k !== 'sync')))),
        div('ec-stack ec-body',
          locked && warn(t('shared-profile')),
          authUnknown && warn(t('credentials-unavailable')),
          expired && warn(t('authExpired')),
          s?.queue?.blocked && !expired && !authUnknown && warn(t('blocked')),
          s && stale && warn(t('refreshFirst')),
          draft && note(t('changed')),
          s && tab && !stale && (!locked || tab === 'account' || tab === 'sync') && h(panes[tab], {
            key: `${tab}:${epoch}`, t, s, active, locked, busy: Boolean(busy) || (locked && tab !== 'account'),
            draft, setDraft, addressDraft, setAddressDraft, range, setRange, run, clear, go,
          }), feedback)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const dictionary = index => Object.fromEntries(Object.entries(copy).map(([key, pair]) => [key, pair[index]]))
        ctx.effect(() => ctx.locale.register(ns, { zh: dictionary(0), en: dictionary(1) }), 'Eupho collector: dictionaries')
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, key: '@local/dsh-eupho-collector', locale: ns }, Settings))
      },
    }
  },
})
