window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  factory(require) {
    const React = require('react')
    const id = 'dsh-douyin-moyu'
    const seat = 'sidebar.right.pane.tab'
    const ns = 'douyinMoyu'
    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'connection', 'shortcuts', 'sessions'],
      async apply(ctx) {
        const [model, ui, player, settings, library, actions] = await Promise.all([
          require.async('./client.model.js'), require.async('./client.ui.js'), require.async('./client.player.js'), require.async('./client.settings.js'),
          require.async('./client.library.js'), require.async('./client.actions.js'),
        ])
        const privacy = model.createPrivacy()
        const t = ctx.locale.bind(ns)
        const dictionaries = Object.fromEntries(Object.keys(ui.dictionaries).map(lang =>
          [lang, { ...ui.dictionaries[lang], ...settings.dictionaries[lang], ...library.dictionaries[lang], ...actions.dictionaries[lang] }]))
        ctx.effect(() => ctx.locale.register(ns, dictionaries))
        const call = model.createRpc(ctx.connection)
        const options = { call, privacy, shortcuts: ctx.shortcuts.catalog }
        const config = settings.makeSettings({ ...options, verificationReason: ui.verificationReason })
        const row = 'plugins.row.config'
        ctx.effect(() => ctx.slots.inject(row, () => ctx.slots.register({ name: row, key: id + '#' + id, locale: ns }, config.Row)))
        ctx.inject(['configForms'], scope => {
          const name = 'settings.plugins.tab'
          scope.effect(() => scope.slots.inject(name, () => scope.slots.register({ name, id, order: 60,
            label: () => t('settingsTab'), locale: ns }, config.tab(scope.configForms.get(id)))))
        })
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id, kind: 'douyin-moyu', keepMounted: true, title: () => t('title'),
          guide: [{ id: 'feed', order: 60, title: () => t('title'), description: () => t('guide'), icon: ui.Icon }],
        }))
        const body = player.makeBody({ model, ui, library, actions, ...options,
          binding: sessionId => ctx.sessions.binding(sessionId) })
        function Title({ useTabInfo, t }) {
          const { tab } = useTabInfo()
          const hidden = React.useSyncExternalStore(privacy.subscribe, privacy.snapshot)
          return hidden ? t('quiet') : React.createElement(React.Fragment, null,
            React.createElement(ui.Icon, { size: 15 }), tab.title)
        }
        for (const [name, component] of [[seat, body], [seat + '.title', Title]]) {
          ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, key: id, locale: ns }, component)))
        }
        const binding = { code: 'KeyM', modifiers: ['primary', 'shift'] }
        const profiles = ['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows']
        ctx.effect(() => ctx.shortcuts.register({
          id: 'douyin-moyu.privacy', label: () => t('togglePrivacy'), aliases: ['老板键', 'hide video'],
          defaults: Object.fromEntries(profiles.map(profile => [profile, binding])),
          regions: ['page', 'editable', 'terminal'], modals: [],
          resolve: () => privacy.available() ? { status: 'handled', run: privacy.toggle } : { status: 'pass' },
        }))
      },
    }
  },
})
