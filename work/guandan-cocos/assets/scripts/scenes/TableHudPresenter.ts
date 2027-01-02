import { tributeInfoText } from '../ui/TableTributeInfoView'
import { Graphics, type Label, Node, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc'
import type { PlayerId, Rank } from '../core/generated'
import type { GameSnapshot } from '../game/GameManager'
import { publicStraightFlushPossibleSuits } from '../game/PublicStraightFlushPossibility'
import type { TeammateHandView } from '../game/TeammateHandProjector'
import type { LobbySnapshot } from '../network/LobbyController'
import { loadGameAsset, type GameAssetLoadCancel } from '../services/GameAssetLoader'
import { requestClassicCardFrame } from '../ui/ClassicCardFrameStore'
import {
  TABLE_GAME_HUD_COUNTER_RANKS, TableGameHud, type TableGameHudActions, type TableGameHudCounterRank,
  type TableGameHudSeatPlace, type TableGameHudState, type TableGameHudSuit, type TableGameHudViewport,
} from '../ui/TableGameHud'
import type { TableHandProjection } from './TableHandInteractionController'
import { projectTableModeLabel, projectTableSeatStatus, projectTableViewer } from './TableSnapshotPresenter'
import { duplicateTableLabel } from './DuplicateTablePresentation'
import { defaultProfileFrame } from '../services/DefaultProfileFrames'
import type { TableTurnClockProjection } from './TableTurnClockController'
import type { UserProfile } from '../services/FrontPageGatewayContracts'
import type { AssetLease } from '../services/LeasedAssetCache'
import { AssetBinding } from '../services/AssetBinding'
const TABLE_TIMER_ART_ASSET = 'ui/table/chicken-timer-frame/texture'
const DEFAULT_AVATAR_ART_ASSET = 'ui/common/default-avatar/texture'
const PLAYER_ORDER: readonly PlayerId[] = ['p1', 'p2', 'p3', 'p4']
const PLAYER_PLACES: readonly TableGameHudSeatPlace[] = ['bottom', 'right', 'top', 'left']
export type TableHudPresenterDependencies = Readonly<{
  root: Node
  playLayer?: Node | null
  animateTribute?: () => boolean
  actions: TableGameHudActions
  lobbySnapshot: () => LobbySnapshot | null
  isMultiplayer: () => boolean
  turnClock: (snapshot: GameSnapshot, humanId: PlayerId) => TableTurnClockProjection | null
  ownProfile?: () => UserProfile | null
  ownAvatarFrame?: () => AssetLease<SpriteFrame> | null
}>
export type TableHudMountOptions = Readonly<{
  turnActionNodes: readonly (Node | null | undefined)[]
  legacyLabels: readonly (Label | null | undefined)[]
  legacySeatNodes: readonly Node[]
}>
export type TableMatchControls = Readonly<{
  hint: Node | null
  pass: Node | null
  play: Node | null
  confirmTribute: Node | null
  finishTribute: Node | null
  nextRound: Node | null
  hintLabel: Label | null
  phaseLabel: Label | null
  levelLabel: Label | null
  overlayLabel: Label | null
}>
/** Owns authoritative HUD projection, presentation assets and HUD-only state. */
export class TableHudPresenter {
  private tableHud: TableGameHud | null = null
  private counterExpanded = false
  private generation = 0
  private timerLoadCancel: GameAssetLoadCancel | null = null
  private avatarLoadCancel: GameAssetLoadCancel | null = null
  private readonly ownAvatar = new AssetBinding<SpriteFrame>(frame => this.tableHud?.setOwnAvatarFrame(frame))

  public constructor (private readonly dependencies: TableHudPresenterDependencies) {}
  public get hud (): TableGameHud | null { return this.tableHud }
  public get node (): Node | null { return this.tableHud?.node ?? null }
  public get mounted (): boolean { return Boolean(this.tableHud) }
  public get visible (): boolean { return Boolean(this.tableHud?.node?.active) }

  public mount (options: TableHudMountOptions): Node {
    if (this.tableHud?.node) return this.tableHud.node
    const generation = ++this.generation
    const hud = new TableGameHud({
      ...this.dependencies.actions,
      onCounterVisibilityChange: expanded => {
        this.counterExpanded = expanded
        this.dependencies.actions.onCounterVisibilityChange?.(expanded)
      },
    })
    this.tableHud = hud
    const hudNode = hud.mount(this.dependencies.root, this.dependencies.playLayer)
    hud.setTurnActionNodes(options.turnActionNodes)
    options.turnActionNodes.forEach(node => { if (node) node.active = false })
    hud.setVisible(false)
    options.legacyLabels.forEach(label => { if (label) label.enabled = false })
    options.legacySeatNodes.forEach(node => {
      const panel = node.getComponent(Graphics)
      if (panel) panel.enabled = false
      const text = node.getChildByName('SeatText')
      if (text) text.active = false
    })
    this.requestTimerArtwork(generation)
    this.requestAvatarArtwork(generation)
    this.requestSuitArtwork(generation)
    return hudNode
  }

  public render (snapshot: GameSnapshot, humanId: PlayerId, hand: TableHandProjection, teammate: TeammateHandView | null = null): void {
    if (!this.tableHud) return
    const turnClock = this.dependencies.turnClock(snapshot, humanId) ?? {
      turnVisible: false,
      turnSeconds: 0,
      turnDurationSeconds: 20,
      turnPlace: 'bottom' as const,
    }
    const seatOrder = snapshot.state.turnOrder
    const humanIndex = seatOrder.indexOf(humanId)
    const lobby = this.dependencies.lobbySnapshot()
    const hideScores = lobby?.roomSettings?.scoreVisibility === 'hidden' && snapshot.phase === 'playing'
    const observing = lobby?.roomRole === 'observer'
    const own = this.dependencies.ownProfile?.()
    const avatarKey = observing ? 'observer' : `${own?.id ?? ''}:${own?.avatarUrl ?? ''}`
    this.ownAvatar.update(avatarKey, () => observing ? null : this.dependencies.ownAvatarFrame?.() ?? null)
    const teamLevels = lobby?.scoreboard?.teamLevels ?? snapshot.teamLevels
    const viewer = projectTableViewer(snapshot.state.players, humanId, teamLevels, snapshot.settlement?.winnerTeam ?? null)
    const ranking = snapshot.settlement?.fullRank ?? snapshot.state.finishedPlayers
    const multiplayer = Boolean(this.dependencies.isMultiplayer() && lobby?.roomId)
    const members = new Set([...(lobby?.members ?? PLAYER_ORDER), ...(lobby?.botPlayerIds ?? [])])
    const seats = seatOrder.map((id, index) => {
      const player = snapshot.state.players[id]
      const finishPlace = ranking.indexOf(id) + 1
      return {
        playerId: id,
        place: PLAYER_PLACES[(index - humanIndex + 4) % 4],
        name: id === humanId && !observing ? `${own?.displayName || player.name}（我）` : player.name,
        status: projectTableSeatStatus(player.hand.length, id === humanId, finishPlace),
        avatarFrame: player.isAI ? defaultProfileFrame(player.name) : undefined,
        active: snapshot.phase === 'playing' && snapshot.state.currentTurn === id,
        offline: multiplayer && !members.has(id),
      }
    })
    this.tableHud.render({
      matchLabel: `本局打 ${String(snapshot.state.currentLevel)}`,
      levelLabel: duplicateTableLabel(lobby?.duplicate, hideScores, snapshot.phase) ?? projectTableModeLabel(snapshot.state, humanId, hideScores, lobby?.entryKind === 'match')
        ?? `我方 ${String(viewer.viewerLevel)}级 · 对方 ${String(viewer.opponentLevel)}级`,
      ...turnClock,
      counterExpanded: this.counterExpanded,
      counterEnabled: !(multiplayer && lobby?.lobbyReadyRequired === true && lobby.roomSettings?.counterEnabled === false),
      cardCounts: this.publicCardCounts(snapshot, teammate?.available ? teammate.playerId : humanId),
      counterPossibleSuits: publicStraightFlushPossibleSuits({
        knownHand: snapshot.state.players[teammate?.available ? teammate.playerId : humanId].hand,
        publicPlays: snapshot.state.playArea,
        otherHandSizes: PLAYER_ORDER.filter(id => id !== (teammate?.available ? teammate.playerId : humanId)).map(id => snapshot.state.players[id].hand.length),
        level: snapshot.state.currentLevel,
        allowAceLowStraight: snapshot.state.ruleProfile.allowA2345Straight,
      }),
      seats,
      availableSuits: hand.availableSuits,
      selectedSuit: hand.selectedSuit,
      lockDecision: hand.lockDecision,
      arrangeRestoreAvailable: hand.arrangeRestoreAvailable,
      handToolsVisible: !observing && snapshot.phase === 'playing' && !snapshot.state.finishedPlayers.includes(humanId),
      arrangeVisible: !observing && !teammate && (snapshot.phase === 'tribute' || (snapshot.phase === 'playing' && !snapshot.state.finishedPlayers.includes(humanId))) && !snapshot.actionPending && !lobby?.trustees?.[humanId],
      tributeReveal: snapshot.phase === 'tribute' && snapshot.tribute && (lobby?.tributeRevealUntil ?? 0) > Date.now()
        ? { tribute: snapshot.tribute, players: snapshot.state.players, until: lobby!.tributeRevealUntil!,
            animate: this.dependencies.animateTribute?.() ?? true } : undefined,
      tributeInfo: snapshot.forcedTributeId ? '已锁定唯一最大牌\n请确认贡牌' : tributeInfoText(snapshot.tribute, snapshot.state.players, snapshot.phase),
      trusteeVisible: !observing && multiplayer && snapshot.phase !== 'settlement' && !lobby?.matchEnded && !snapshot.state.finishedPlayers.includes(humanId),
      trusteeActive: Boolean(lobby?.trustees?.[humanId]),
      handViewLabel: observing ? `${snapshot.state.players[humanId].name}的手牌 · ${lobby?.roomSettings?.spectator === 'live' ? '实时观战' : '延迟观战'} · 点头像切换` : teammate ? (teammate.available ? '队友视角 · 仅观看' : '队友手牌暂不可用') : '',
    })
  }

  public update (patch: Partial<TableGameHudState>): void { this.tableHud?.update(patch) }
  public setVisible (visible: boolean): void { this.tableHud?.setVisible(visible) }
  public layout (viewport: TableGameHudViewport): void { this.tableHud?.layout(viewport) }
  public hitTestInteractiveScreenPoint (point: Readonly<{ x: number, y: number }>): boolean {
    return this.tableHud?.hitTestInteractiveScreenPoint(point) ?? false
  }

  public dispose (): void {
    this.generation += 1
    this.timerLoadCancel?.()
    this.avatarLoadCancel?.()
    this.timerLoadCancel = null
    this.avatarLoadCancel = null
    this.ownAvatar.clear()
    this.tableHud?.dispose()
    this.tableHud = null
  }

  /** Counts public unknowns only: two decks minus the viewer hand and revealed plays. */
  private publicCardCounts (snapshot: GameSnapshot, humanId: PlayerId): Record<TableGameHudCounterRank, number> {
    const counts = {} as Record<TableGameHudCounterRank, number>
    TABLE_GAME_HUD_COUNTER_RANKS.forEach(rank => { counts[rank] = rank === '小王' || rank === '大王' ? 2 : 8 })
    const remove = (rank: Rank): void => {
      const key = rank === 'Small' ? '小王' : rank === 'Big' ? '大王' : String(rank) as TableGameHudCounterRank
      counts[key] = Math.max(0, counts[key] - 1)
    }
    snapshot.state.players[humanId].hand.forEach(card => remove(card.rank))
    snapshot.state.playArea.forEach(action => action.cards.forEach(card => remove(card.rank)))
    return counts
  }

  private requestTimerArtwork (generation: number): void {
    this.timerLoadCancel = loadGameAsset(TABLE_TIMER_ART_ASSET, Texture2D, (error, texture) => {
      if (!this.isCurrent(generation)) return
      this.timerLoadCancel = null
      if (error || !texture) {
        if (error) console.warn('Unable to load the chicken timer artwork; using the circular fallback.', error)
        return
      }
      const artwork = new Node('ChickenTimerArtwork')
      artwork.addComponent(UITransform).setContentSize(112, 112)
      const sprite = artwork.addComponent(Sprite)
      sprite.sizeMode = Sprite.SizeMode.CUSTOM
      const frame = new SpriteFrame()
      frame.texture = texture
      sprite.spriteFrame = frame
      this.tableHud?.setTimerArtwork(artwork)
    })
  }

  private requestAvatarArtwork (generation: number): void {
    this.avatarLoadCancel = loadGameAsset(DEFAULT_AVATAR_ART_ASSET, Texture2D, (error, texture) => {
      if (!this.isCurrent(generation)) return
      this.avatarLoadCancel = null
      if (error || !texture) {
        if (error) console.warn('Unable to load the default avatar artwork.', error)
        return
      }
      const frame = new SpriteFrame()
      frame.texture = texture
      this.tableHud?.setDefaultAvatarFrame(frame)
    })
  }

  private requestSuitArtwork (generation: number): void {
    const suits: readonly TableGameHudSuit[] = ['spade', 'heart', 'club', 'diamond']
    void Promise.all(suits.map(async suit => [suit, await requestClassicCardFrame(`shape_${suit}_s`)] as const))
      .then(entries => {
        if (!this.isCurrent(generation)) return
        const frames: Partial<Record<TableGameHudSuit, SpriteFrame>> = {}
        entries.forEach(([suit, frame]) => { if (frame) frames[suit] = frame })
        this.tableHud?.setSuitFrames(frames)
      })
  }

  private isCurrent (generation: number): boolean {
    return generation === this.generation && Boolean(this.tableHud && this.dependencies.root.isValid)
  }
}
