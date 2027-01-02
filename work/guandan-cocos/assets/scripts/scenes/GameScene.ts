import { _decorator, Component, Label, Node, sys, Texture2D, UITransform } from 'cc'
import { GameManager, playValidationHint } from '../game/GameManager'
import { HandController } from '../ui/HandController'
import { GameSession } from '../session/GameSession'
import { LobbyController, type FriendRoomSettings } from '../network/LobbyController'
import { PlayerSeatController } from '../ui/PlayerSeatController'
import { PlayAreaController } from '../ui/PlayAreaController'
import { CocosAudioController } from '../audio/CocosAudioController'
import { getRuleProfile, type PlayerId } from '../core/generated'
import { ScreenAdapter, type TableViewport } from '../ui/ScreenAdapter'
import { EffectController } from '../effects/EffectController'
import { TapFeedbackController } from '../effects/TapFeedbackController'
import { RuntimeUiFactory } from '../ui/RuntimeUiFactory'
import { hitTestVisibleNodes } from '../ui/TableGameHudFoundation'
import { createDevelopmentGateways } from '../services/DevelopmentApis'
import type { FrontPageGateways, MatchTicket } from '../services/FrontPageGatewayContracts'
import { createHttpGateways, type PlatformLoginCredential } from '../services/PlatformApi'
import { requestWechatLoginCredential, type WechatLoginApi } from '../services/WechatLoginProvider'
import { resolveClientNetworkConfig } from '../services/RuntimeClientConfig'
import { FrontPageController } from './FrontPageController'
import { createFrontPagePreviewData } from '../development/FrontPagePreviewData'
import { SceneBackdropController } from './SceneBackdropController'
import { StartupCoordinator } from './StartupCoordinator'
import { TableOverlayController } from './TableOverlayController'
import { TABLE_HUD_TURN_OPERATION_ANCHORS } from '../ui/TableHudLayoutPolicy'
import { TableTurnClockController } from './TableTurnClockController'
import { TableHandInteractionController } from './TableHandInteractionController'
import { TableHudPresenter } from './TableHudPresenter'
import { PlatformMatchRecoveryCoordinator } from './PlatformMatchRecoveryCoordinator'
import { TableMatchCoordinator } from './TableMatchCoordinator'
import { renderDuplicateTableStatus } from './DuplicateTableStatusView'
import { TableLayoutAuditBridge } from './TableLayoutAuditBridge'
import { orderTableLayers } from '../ui/TableLayerOrder'

import { buildTableSceneNodes, type TableSceneNodes } from './TableSceneNodes'
import { layoutTableNodes, layoutTableSeats } from './TableSceneLayout'

const { ccclass, property } = _decorator

const PLATFORM_LOGIN_TIMEOUT_MS = 8_000

/** Attach this to the Game scene root and bind editor nodes in the Inspector. */
@ccclass('GameScene')
export class GameScene extends Component {
  @property(Texture2D)
  /** Serialized scene dependency: this image must always stay in the first package. */
  public startupTexture: Texture2D | null = null

  @property(GameSession)
  public session: GameSession | null = null

  @property(GameManager)
  public gameManager: GameManager | null = null

  @property(LobbyController)
  public lobby: LobbyController | null = null

  @property(CocosAudioController)
  public audio: CocosAudioController | null = null

  @property
  /** Production must set a wss:// endpoint in the Inspector or build profile. */
  public lobbyEndpoint = ''

  @property
  /** Optional HTTP platform API; blank keeps the local development catalog. */
  public platformEndpoint = ''

  @property
  /** Local-only switch. Production should keep this false and use wx.login. */
  public platformAllowDevelopmentLogin = false

  @property
  /** Local LAN test only. Production should keep this false so match tickets require wss://. */
  public platformAllowInsecureGameEndpoint = false

  @property
  /** Local LAN HTTP test only. Production must keep this false so access tokens use HTTPS. */
  public platformAllowInsecureEndpoint = false

  @property(HandController)
  public hand: HandController | null = null

  @property(PlayAreaController)
  public playArea: PlayAreaController | null = null

  @property(Label)
  public hintLabel: Label | null = null

  @property(Label)
  public phaseLabel: Label | null = null

  @property(Label)
  public overlayLabel: Label | null = null

  @property(Node)
  public playButton: Node | null = null

  @property(Node)
  public passButton: Node | null = null

  @property(Node)
  public hintButton: Node | null = null

  @property(Node)
  public confirmTributeButton: Node | null = null

  @property(Node)
  public finishTributeButton: Node | null = null

  @property(Node)
  public nextRoundButton: Node | null = null

  private playerSeats = new Map<string, PlayerSeatController>()
  private backdropController: SceneBackdropController | null = null
  private screen: ScreenAdapter | null = null
  private ui: RuntimeUiFactory | null = null
  private tableHudPresenter: TableHudPresenter | null = null
  private frontPages: FrontPageController | null = null
  private levelLabel: Label | null = null
  private countdownLabel: Label | null = null
  private tableOverlays: TableOverlayController | null = null
  private tableTurnClock: TableTurnClockController | null = null
  private tableShakeRoot: Node | null = null
  private flightRoot: Node | null = null
  private topEffectRoot: Node | null = null
  private effects: EffectController | null = null
  private effectVisibilityRevision = 0
  private tableHandInteraction: TableHandInteractionController | null = null
  private friendRoomWaitingVisible = false
  private startupCoordinator: StartupCoordinator | null = null
  private matchRecovery: PlatformMatchRecoveryCoordinator | null = null
  private tableMatch: TableMatchCoordinator | null = null
  private tableLayoutAuditBridge: TableLayoutAuditBridge | null = null

  protected onLoad (): void {
    const screen = (this.getComponent(ScreenAdapter) ?? this.addComponent(ScreenAdapter)) as ScreenAdapter
    this.screen = screen
    const backdropController = new SceneBackdropController(this.node, () => this.screen?.viewport ?? null)
    this.backdropController = backdropController
    this.startupCoordinator = new StartupCoordinator({
      sceneRoot: this.node,
      startupTexture: this.startupTexture,
      initialViewport: screen.viewport,
      backdrop: backdropController,
      initializeApplication: async () => { this.initializeGame(); if (!await this.effects?.preloadResources()) throw new Error('Game effect resources are incomplete.') },
      resizeApplication: viewport => this.applyResponsiveLayout(viewport),
      onReady: () => this.frontPages?.showMenu(),
    })
    screen.events.on('guandan:viewport', this.handleViewport, this)
    this.startupCoordinator.begin()
  }

  protected start (): void {
    this.startupCoordinator?.markSceneStarted()
  }

  private handleViewport (viewport: TableViewport): void {
    this.startupCoordinator?.resize(viewport)
  }

  private initializeGame (): void {
    if (!this.session) this.session = this.getComponent(GameSession) ?? this.addComponent(GameSession)
    if (!this.gameManager) this.gameManager = this.getComponent(GameManager) ?? this.addComponent(GameManager)
    if (!this.lobby) this.lobby = this.getComponent(LobbyController) ?? this.addComponent(LobbyController)
    if (!this.audio) this.audio = this.getComponent(CocosAudioController) ?? this.addComponent(CocosAudioController)
    const screen = this.screen ?? (this.getComponent(ScreenAdapter) ?? this.addComponent(ScreenAdapter)) as ScreenAdapter
    this.screen = screen
    this.ui = new RuntimeUiFactory(this.node)
    const manager = this.gameManager!
    const lobby = this.lobby!
    const audio = this.audio!
    manager.session = this.session
    manager.lobby = lobby
    lobby.session = this.session
    audio.session = this.session
    this.ensureFallbackUi()
    this.tableOverlays = new TableOverlayController({
      root: this.node,
      ui: this.ui,
      lobby,
      initialViewport: screen.viewport,
      getHumanId: () => this.session?.snapshot.myPlayerId ?? 'p1',
      isMultiplayer: () => Boolean(this.session?.snapshot.isMultiplayer),
      shouldLeaveImmediately: () => {
        const multiplayer = Boolean(this.session?.snapshot.isMultiplayer)
        const latest = this.tableMatch?.snapshot
        return Boolean(this.lobby?.snapshot.matchEnded || (latest?.phase === 'settlement' && (!multiplayer || latest.settlement?.isGameWon)))
      },
      playerName: playerId => this.tableMatch?.snapshot?.state.players[playerId].name ?? playerId,
      leaveTable: () => this.tableMatch?.leaveTableToMenu(),
      schedule: (callback, intervalSeconds) => this.schedule(callback, intervalSeconds),
      scheduleOnce: (callback, delaySeconds) => this.scheduleOnce(callback, delaySeconds),
      unschedule: callback => this.unschedule(callback),
    })
    this.ensureEffectHierarchy()
    const taps = this.getComponent(TapFeedbackController) ?? this.addComponent(TapFeedbackController)
    taps?.init(() => this.session?.snapshot.settings.effectQuality !== 'off')
    this.tableHandInteraction = new TableHandInteractionController({
      ruleAuthority: manager,
      getHumanId: () => this.session?.snapshot.myPlayerId ?? 'p1',
      getRuntimeSettings: humanId => {
        const friendRoomSettings = this.activeFriendRoomSettings()
        const multiplayer = Boolean(this.session?.snapshot.isMultiplayer)
        return {
          sortOrder: friendRoomSettings?.sortOrder ?? this.session?.snapshot.settings.sortOrder ?? 'desc',
          autoSort: !friendRoomSettings || friendRoomSettings.autoSort,
          ruleProfile: this.tableMatch?.snapshot?.state.ruleProfile ?? this.session?.ruleProfile ?? getRuleProfile('classic'),
          multiplayer,
          trustee: multiplayer && Boolean(this.session?.snapshot.isObserver || this.lobby?.snapshot.trustees?.[humanId] || this.lobby?.snapshot.matchEnded),
          deadlinePlayerId: this.lobby?.snapshot.deadlinePlayerId ?? null,
        }
      },
      refresh: () => {
        if (this.tableMatch?.hasSnapshot) this.tableMatch.refresh()
        else this.tableHudPresenter?.update({ lockDecision: { kind: 'unavailable', reason: 'interaction-blocked' } })
      },
      showToast: message => this.tableOverlays?.showToast(message),
      showNotice: (title, detail) => this.tableOverlays?.showNotice(title, detail),
      validationHint: playValidationHint,
      captureSelectedOrigins: cardIds => {
        this.effects?.captureLocalOrigins(this.hand?.captureCardOrigins(cardIds) ?? [])
      },
    })
    this.mountTableHud()
    if (!this.countdownLabel) throw new Error('Table countdown label is not initialized')
    this.tableTurnClock = new TableTurnClockController({
      label: this.countdownLabel,
      tableHud: () => this.tableHudPresenter?.hud ?? null,
      isMultiplayer: () => Boolean(this.session?.snapshot.isMultiplayer),
      lobbySnapshot: () => this.lobby?.snapshot ?? null,
      playCountdown: seconds => this.audio?.playCountdown(seconds),
      schedule: (callback, intervalSeconds) => this.schedule(callback, intervalSeconds),
      unschedule: callback => this.unschedule(callback),
    })
    const frontPageGateways = this.createFrontPageGateways()
    this.matchRecovery = new PlatformMatchRecoveryCoordinator({
      configured: frontPageGateways.configured, gateway: frontPageGateways.matchRecovery, lobby,
      enterLobby: () => this.session?.enterLobby(),
      restoreFriendRoom: entry => this.frontPages?.restoreFriendRoomReservation(entry),
      restoreMatchOrigin: entry => this.frontPages?.restoreMatchOrigin(entry.roomId, entry.queueId),
      onPendingChanged: pending => this.frontPages?.setRecoveryPending(pending),
      showRecoveryAvailable: message => {
        lobby.offerActiveMatchRecovery(message)
        this.frontPages?.showRecoveryMenu()
      },
      showNotice: (title, detail) => this.tableOverlays?.showNotice(title, detail),
      isDisposed: () => !this.node.isValid,
    })
    this.frontPages = new FrontPageController(this.node, this.session!, lobby, screen, {
      showToast: message => this.tableOverlays?.showToast(message),
      refreshProfile: () => this.tableMatch?.refresh(),
      setTableVisible: visible => this.setTableVisible(visible),
      setFriendRoomWaitingVisible: visible => this.setFriendRoomWaitingVisible(visible),
      closeModal: () => this.tableOverlays?.clearModal(),
      showNotice: (title, detail) => this.tableOverlays?.showNotice(title, detail),
      scheduleOnce: (callback, delaySeconds) => this.scheduleOnce(callback, delaySeconds),
      getLobbyEndpoint: () => this.resolvedLobbyEndpoint(),
      enterMatchedGame: ticket => this.enterMatchedGame(ticket),
    }, frontPageGateways, createFrontPagePreviewData())
    this.applyResponsiveLayout(screen.viewport)
    this.hand?.node.on('guandan:card-toggle', this.tableHandInteraction.handleCardToggle, this.tableHandInteraction)
    this.playButton?.on(Node.EventType.TOUCH_END, this.tableHandInteraction.playSelected, this.tableHandInteraction)
    this.passButton?.on(Node.EventType.TOUCH_END, manager.pass, manager)
    this.hintButton?.on(Node.EventType.TOUCH_END, this.tableHandInteraction.handleHint, this.tableHandInteraction)
    this.confirmTributeButton?.on(Node.EventType.TOUCH_END, manager.confirmTribute, manager)
    this.finishTributeButton?.on(Node.EventType.TOUCH_END, manager.finishTribute, manager)
    this.tableMatch = new TableMatchCoordinator({
      session: this.session!, manager, lobby, audio, effects: this.effects!, hand: this.hand!, playArea: this.playArea!,
      playerSeats: this.playerSeats, frontPages: this.frontPages!, overlays: this.tableOverlays!,
      turnClock: this.tableTurnClock!, handInteraction: this.tableHandInteraction!, hud: this.tableHudPresenter!,
      controls: {
        hint: this.hintButton, pass: this.passButton, play: this.playButton,
        confirmTribute: this.confirmTributeButton, finishTribute: this.finishTributeButton,
        nextRound: this.nextRoundButton,
        hintLabel: this.hintLabel, phaseLabel: this.phaseLabel, levelLabel: this.levelLabel, overlayLabel: this.overlayLabel,
      },
      controlsY: () => this.tableControlsY(),
      renderDuplicateStatus: () => { if (this.tableHudPresenter?.node) renderDuplicateTableStatus(this.tableHudPresenter.node, screen, lobby, lobby.snapshot) },
      layoutSeats: humanId => this.layoutSeats(humanId),
      setTableVisible: visible => this.setTableVisible(visible),
      setFriendRoomWaitingVisible: visible => this.setFriendRoomWaitingVisible(visible),
    })
    this.tableMatch.mount()
    this.session?.events.on('guandan:session', this.refreshBackdropTheme, this)
    this.matchRecovery.start()
  }

  private createFrontPageGateways (): FrontPageGateways {
    const config = this.resolvedNetworkConfig()
    const endpoint = config.platformEndpoint
    if (!endpoint) return createDevelopmentGateways()
    const accessTokenKey = `guandan-platform-token:${endpoint}`
    return createHttpGateways({
      baseUrl: endpoint,
      deviceId: this.platformDeviceId(),
      displayName: '陵水玩家',
      allowDevelopmentLogin: config.platformAllowDevelopmentLogin,
      httpEndpointPolicy: config.platformAllowInsecureEndpoint ? 'allow-insecure' : 'secure-only',
      gameEndpointPolicy: config.platformAllowInsecureGameEndpoint ? 'allow-insecure' : 'secure-only',
      loginTimeoutMs: PLATFORM_LOGIN_TIMEOUT_MS,
      loginProvider: config.platformAllowDevelopmentLogin ? undefined : () => this.platformLoginCredential(),
      credentialStore: {
        getAccessToken: () => sys.localStorage.getItem(accessTokenKey),
        setAccessToken: token => sys.localStorage.setItem(accessTokenKey, token),
        clearAccessToken: () => sys.localStorage.removeItem(accessTokenKey),
      },
    })
  }

  private resolvedLobbyEndpoint (): string {
    return this.resolvedNetworkConfig().lobbyEndpoint
  }

  private resolvedNetworkConfig () {
    return resolveClientNetworkConfig({
      lobbyEndpoint: this.lobbyEndpoint, platformEndpoint: this.platformEndpoint,
      platformAllowDevelopmentLogin: this.platformAllowDevelopmentLogin,
      platformAllowInsecureEndpoint: this.platformAllowInsecureEndpoint,
      platformAllowInsecureGameEndpoint: this.platformAllowInsecureGameEndpoint,
    })
  }

  private platformLoginCredential (): Promise<PlatformLoginCredential> {
    const wxApi = (globalThis as unknown as { wx?: WechatLoginApi }).wx
    return requestWechatLoginCredential(wxApi, PLATFORM_LOGIN_TIMEOUT_MS)
  }

  private platformDeviceId (): string {
    const key = 'guandan-platform-device-id-v1'
    const existing = sys.localStorage.getItem(key)
    if (existing) return existing
    const created = `cocos-${Date.now().toString(36)}-${Math.floor(Math.random() * 1_000_000_000).toString(36)}`
    sys.localStorage.setItem(key, created)
    return created
  }

  private enterMatchedGame (ticket: MatchTicket): void {
    if (!ticket.entryAttemptId || !ticket.roomId || !ticket.gameEndpoint || !ticket.joinToken || !ticket.seat) {
      this.tableOverlays?.showNotice('比赛匹配失败', '匹配服务返回了不完整的房间凭证')
      return
    }
    if (this.topEffectRoot) this.topEffectRoot.active = true
    this.session?.enterLobby()
    this.lobby?.enterMatchedRoom({
      entryAttemptId: ticket.entryAttemptId,
      roomId: ticket.roomId,
      gameEndpoint: ticket.gameEndpoint,
      gameTicket: ticket.joinToken,
      seat: ticket.seat,
      expiresAt: ticket.expiresAt,
      displayName: '陵水玩家',
      ticketPurpose: 'entry',
    })
  }

  protected onDestroy (): void {
    this.tableLayoutAuditBridge?.dispose()
    this.tableLayoutAuditBridge = null
    this.matchRecovery?.dispose()
    this.matchRecovery = null
    this.startupCoordinator?.dispose()
    this.startupCoordinator = null
    this.tableMatch?.dispose()
    this.tableMatch = null
    if (this.tableHandInteraction) {
      this.hand?.node.off('guandan:card-toggle', this.tableHandInteraction.handleCardToggle, this.tableHandInteraction)
      this.playButton?.off(Node.EventType.TOUCH_END, this.tableHandInteraction.playSelected, this.tableHandInteraction)
      this.hintButton?.off(Node.EventType.TOUCH_END, this.tableHandInteraction.handleHint, this.tableHandInteraction)
      this.tableHandInteraction.resetForTableExit()
      this.tableHandInteraction = null
    }
    this.tableOverlays?.dispose()
    this.tableOverlays = null
    this.tableTurnClock?.dispose()
    this.tableTurnClock = null
    this.screen?.events.off('guandan:viewport', this.handleViewport, this)
    this.session?.events.off('guandan:session', this.refreshBackdropTheme, this)
    this.backdropController?.dispose()
    this.backdropController = null
    this.frontPages?.destroy()
    this.frontPages = null
    this.hand?.setTouchExclusionPredicate(null)
    this.tableHudPresenter?.dispose()
    this.tableHudPresenter = null
  }

  private activeFriendRoomSettings (): FriendRoomSettings | null {
    const lobby = this.lobby?.snapshot
    if (!this.session?.snapshot.isMultiplayer || !lobby?.roomId || lobby.lobbyReadyRequired !== true) return null
    return lobby.roomSettings ?? null
  }

  /** Lets the first playable scene run before the art prefabs are bound in Creator. */
  private tableNodeBindings (): TableSceneNodes {
    return {
      hand: this.hand,
      playArea: this.playArea,
      hintLabel: this.hintLabel,
      phaseLabel: this.phaseLabel,
      overlayLabel: this.overlayLabel,
      levelLabel: this.levelLabel,
      countdownLabel: this.countdownLabel,
      playButton: this.playButton,
      passButton: this.passButton,
      hintButton: this.hintButton,
      confirmTributeButton: this.confirmTributeButton,
      finishTributeButton: this.finishTributeButton,
      nextRoundButton: this.nextRoundButton,
      playerSeats: this.playerSeats,
    }
  }

  private ensureFallbackUi (): void {
    if (!this.ui) throw new Error('Runtime UI factory is not initialized')
    this.backdropController?.mount()
    const nodes = buildTableSceneNodes(this.node, this.ui, this.tableNodeBindings())
    ;({
      hand: this.hand, playArea: this.playArea,
      hintLabel: this.hintLabel, phaseLabel: this.phaseLabel, overlayLabel: this.overlayLabel,
      levelLabel: this.levelLabel, countdownLabel: this.countdownLabel,
      playButton: this.playButton, passButton: this.passButton, hintButton: this.hintButton,
      confirmTributeButton: this.confirmTributeButton, finishTributeButton: this.finishTributeButton,
      nextRoundButton: this.nextRoundButton,
      playerSeats: this.playerSeats,
    } = nodes)
  }

  /** Mounts the table chrome above flights and below major effects. */
  private mountTableHud (): void {
    if (this.tableHudPresenter) return
    const presenter = new TableHudPresenter({
      root: this.node,
      playLayer: this.tableShakeRoot,
      animateTribute: () => this.session?.snapshot.settings.effectQuality !== 'off',
      actions: {
        onBack: () => this.tableOverlays?.requestLeave(),
        onSuitSelect: suit => this.tableHandInteraction?.handleSuitIntent(suit),
        onHandLockAction: () => this.tableHandInteraction?.handleLockAction(),
        onArrange: () => this.tableHandInteraction?.handleArrangeIntent(),
        onTrustee: () => this.tableMatch?.toggleTrustee(),
        onOwnAvatar: () => { if (!this.session?.snapshot.isObserver) this.frontPages?.showProfileEditor() },
        onSeatAvatar: playerId => { if (this.session?.snapshot.isObserver) this.lobby?.watchPlayer(playerId) },
      },
      lobbySnapshot: () => this.lobby?.snapshot ?? null,
      isMultiplayer: () => Boolean(this.session?.snapshot.isMultiplayer),
      turnClock: (snapshot, humanId) => this.tableTurnClock?.project(snapshot, humanId) ?? null,
      ownProfile: () => this.frontPages?.ownProfile ?? null,
      ownAvatarFrame: () => this.frontPages?.ownAvatarFrame() ?? null,
    })
    this.tableHudPresenter = presenter
    const hudNode = presenter.mount({
      turnActionNodes: [this.hintButton, this.passButton, this.playButton],
      legacyLabels: [this.levelLabel, this.countdownLabel],
      legacySeatNodes: Array.from(this.playerSeats.values(), seat => seat.node),
    })
    this.hand?.setTouchExclusionPredicate(screenPoint => {
      return Boolean(this.tableOverlays?.blocksHandInput || this.frontPages?.profileEditorOpen) || presenter.hitTestInteractiveScreenPoint(screenPoint) || hitTestVisibleNodes(
        [this.confirmTributeButton, this.finishTributeButton, this.nextRoundButton], screenPoint,
      )
    })
    this.tableLayoutAuditBridge = new TableLayoutAuditBridge({
      viewport: () => this.screen?.viewport ?? null,
      handNode: () => this.hand?.node ?? null,
      playArea: () => this.playArea,
      humanId: () => this.session?.snapshot.myPlayerId ?? 'p1',
      seatOrder: () => this.tableMatch?.snapshot?.state.turnOrder ?? ['p1', 'p2', 'p3', 'p4'],
      hudRoot: () => presenter.node,
      auxiliaryNodes: () => [
        { id: 'tribute-confirm', label: this.confirmTributeButton?.getComponentInChildren(Label)?.string ?? '确认贡牌', role: 'control', interactive: true, node: this.confirmTributeButton },
        { id: 'tribute-finish', label: '开始本局', role: 'control', interactive: true, node: this.finishTributeButton },
        { id: 'next-round', label: '下一局操作', role: 'control', interactive: true, node: this.nextRoundButton },
      ],
    })
    this.tableLayoutAuditBridge.install()
    orderTableLayers(this.node, [this.hand?.node, this.flightRoot, this.topEffectRoot, hudNode,
      this.confirmTributeButton, this.finishTributeButton, this.nextRoundButton])
  }

  /** Separates shakeable table content, card flights, HUD and top-level effects. */
  private ensureEffectHierarchy (): void {
    if (this.effects) return
    this.tableShakeRoot = new Node('GameTableShakeRoot')
    this.tableShakeRoot.parent = this.node
    this.tableShakeRoot.addComponent(UITransform).setContentSize(1280, 720)
    this.playArea?.node.setParent(this.tableShakeRoot, true)
    this.playerSeats.forEach(seat => seat.node.setParent(this.tableShakeRoot!, true))

    this.flightRoot = new Node('CardFlightRoot')
    this.flightRoot.parent = this.node
    this.flightRoot.addComponent(UITransform).setContentSize(1280, 720)
    this.topEffectRoot = new Node('TopEffectRoot')
    this.topEffectRoot.parent = this.node
    this.topEffectRoot.addComponent(UITransform).setContentSize(1280, 720)
    const effects = (this.getComponent(EffectController) ?? this.addComponent(EffectController)) as EffectController
    this.effects = effects
    effects.setup(
      this.tableShakeRoot,
      this.flightRoot,
      this.topEffectRoot,
      key => this.audio?.playEffect(key),
      action => this.audio?.playActionVoice(action),
      () => (this.hand?.collectCardBlastTargets() ?? []).concat(this.playArea?.collectCardBlastTargets() ?? []),
    )
    const settings = this.session?.snapshot.settings
    if (settings) effects.configure(settings.effectQuality, settings.hapticEnabled)
    orderTableLayers(this.node, [this.hand?.node, this.flightRoot, this.topEffectRoot])
  }

  private setTableVisible (visible: boolean): void {
    this.friendRoomWaitingVisible = false
    if (!visible) this.audio?.cancelTransientPlayback()
    this.audio?.setBgmMode(visible ? 'battle' : 'lobby')
    this.backdropController?.setMode(visible ? 'table' : 'lobby')
    if (!visible) {
      this.tableTurnClock?.reset()
      this.tableMatch?.handleTableHidden()
      this.tableHandInteraction?.resetForTableExit()
      this.playArea?.clearPresentation()
    }
    this.tableOverlays?.setTableVisible(visible)
    this.tableHudPresenter?.setVisible(visible)
    const tableNodes = [this.hand?.node, this.tableShakeRoot, this.hintLabel?.node, this.phaseLabel?.node, this.levelLabel?.node, this.countdownLabel?.node, this.overlayLabel?.node, this.confirmTributeButton, this.finishTributeButton, this.nextRoundButton]
    tableNodes.push(...Array.from(this.playerSeats.values(), seat => seat.node))
    tableNodes.forEach(node => { if (node) node.active = visible })
    const revision = ++this.effectVisibilityRevision
    const effectRoots = [this.flightRoot, this.topEffectRoot]
    effectRoots.forEach(node => { if (node) node.active = visible || Boolean(this.effects?.hasPendingEffects) })
    const finishHiding = (): void => {
      if (!this.node.isValid || revision !== this.effectVisibilityRevision) return
      if (this.effects?.hasPendingEffects) { void this.effects.whenEffectsIdle().then(finishHiding); return }
      effectRoots.forEach(node => { if (node?.isValid) node.active = false })
    }
    if (!visible) finishHiding()
    if (!visible) {
      ;[this.playButton, this.passButton, this.hintButton].forEach(node => { if (node) node.active = false })
    }
  }

  private setFriendRoomWaitingVisible (visible: boolean): void {
    if (visible && this.friendRoomWaitingVisible) {
      this.backdropController?.setMode('table')
      return
    }
    if (visible) {
      this.setTableVisible(false)
      this.friendRoomWaitingVisible = true
      this.audio?.setBgmMode('lobby')
      this.backdropController?.setMode('table')
      return
    }
    this.friendRoomWaitingVisible = false
    if (!this.tableHudPresenter?.visible) this.backdropController?.setMode('lobby')
  }

  private layoutSeats (humanId: PlayerId): void {
    layoutTableSeats(humanId, this.screen, this.playerSeats, this.tableMatch?.snapshot?.state.turnOrder)
  }

  private tableControlsY (): number {
    return TABLE_HUD_TURN_OPERATION_ANCHORS.bottom.y
  }

  private applyResponsiveLayout (viewport: TableViewport): void {
    this.frontPages?.resize(viewport.width, viewport.height)
    layoutTableNodes(viewport, this.screen, this.tableNodeBindings(),
      [this.tableShakeRoot, this.flightRoot, this.topEffectRoot], Boolean(this.tableHudPresenter?.mounted))
    this.tableOverlays?.resize(viewport)
    this.backdropController?.resize(viewport)
    this.tableHudPresenter?.layout(viewport)
    this.tableMatch?.refresh()
  }

  private refreshBackdropTheme (): void {
    if (this.screen) this.backdropController?.resize(this.screen.viewport)
    const settings = this.session?.snapshot.settings
    if (settings) this.effects?.configure(settings.effectQuality, settings.hapticEnabled)
  }


}
