import { Node, Tween, Vec3 } from 'cc'

type Motion = { position: Vec3, scale: Vec3, angle: number }
type Entry = { origin: Motion, channels: Set<Motion> }

/** One transform writer combines independent feedback without replacing a running tween. */
export class EffectMotionMixer {
  private readonly entries = new Map<Node, Entry>()

  public acquire (node: Node): { motion: Motion, update: () => void, release: () => void } {
    let entry = this.entries.get(node)
    if (!entry) {
      entry = { origin: { position: node.position.clone(), scale: node.scale.clone(), angle: node.angle }, channels: new Set() }
      this.entries.set(node, entry)
    }
    const owned = entry
    const motion: Motion = { position: new Vec3(), scale: new Vec3(1, 1, 1), angle: 0 }
    owned.channels.add(motion)
    let released = false
    const update = (): void => {
      if (released || !node.isValid) return
      this.apply(node, owned)
    }
    return { motion, update, release: () => {
      if (released) return
      released = true
      Tween.stopAllByTarget(motion)
      owned.channels.delete(motion)
      if (node.isValid) this.apply(node, owned)
      if (!owned.channels.size) this.entries.delete(node)
    } }
  }

  private apply (node: Node, entry: Entry): void {
    const position = entry.origin.position.clone(), scale = entry.origin.scale.clone()
    let angle = entry.origin.angle
    entry.channels.forEach(motion => {
      position.x += motion.position.x; position.y += motion.position.y; position.z += motion.position.z
      scale.x *= motion.scale.x; scale.y *= motion.scale.y; scale.z *= motion.scale.z
      angle += motion.angle
    })
    node.setPosition(position); node.setScale(scale); node.setRotationFromEuler(0, 0, angle)
  }
}
