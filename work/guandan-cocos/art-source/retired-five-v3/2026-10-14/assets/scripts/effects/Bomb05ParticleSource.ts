/** Pure portable CPU shape generator. No Canvas, DOM, random(), image file or shader dependency. */
export type Bomb05Shape = Readonly<{ center: readonly [number, number], size: readonly [number, number], rgb: readonly [number, number, number] }>
export type Bomb05ParticleSource = Readonly<{
  canvas: readonly [number, number]
  coreShapes: readonly Bomb05Shape[]
  glow: Bomb05Shape & Readonly<{ opacity: number, runtimeGaussianSigmaSourcePixels: number }>
}>
export type Bomb05Recipe = Readonly<{ recipeVersion: 1, effectId: string, particles: readonly {id: string}[], particleSource: Bomb05ParticleSource }>

export function parseBomb05Recipe(value: unknown): Bomb05Recipe {
  const recipe = value as Bomb05Recipe
  if (!recipe || recipe.recipeVersion !== 1 || recipe.effectId !== 'five-bomb-v3' || !Array.isArray(recipe.particles) || recipe.particles.length !== 14 || new Set(recipe.particles.map(p=>p.id)).size !== 14) throw Error('Invalid Bomb05 recipe')
  const source = recipe.particleSource
  if (!source || source.canvas[0] !== 64 || source.canvas[1] !== 64 || source.coreShapes.length !== 3 || !Number.isFinite(source.glow.runtimeGaussianSigmaSourcePixels) || source.glow.runtimeGaussianSigmaSourcePixels <= 0 || source.glow.runtimeGaussianSigmaSourcePixels > 4) throw Error('Invalid particle source')
  for (const shape of [...source.coreShapes, source.glow]) {
    if (shape.center.length !== 2 || shape.size.length !== 2 || shape.rgb.length !== 3 || !shape.center.every(Number.isFinite) || !shape.size.every(n=>Number.isFinite(n)&&n>0&&n<=64) || !shape.rgb.every(n=>Number.isFinite(n)&&n>=0&&n<=1)) throw Error('Invalid ellipse data')
  }
  if (!(source.glow.opacity >= 0 && source.glow.opacity <= 1)) throw Error('Invalid glow opacity')
  return recipe
}

/** AE blur 3 was measured as sigma 0.85 source pixels; conversion lives in JSON. */
export function generateBomb05ParticleRGBA(source: Bomb05ParticleSource): Uint8Array {
  const [width,height]=source.canvas, count=width*height, supersample=8
  const mask=(shape:Bomb05Shape):Float64Array=>{
    const out=new Float64Array(count), [cx,cy]=shape.center, [w,h]=shape.size
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      let hits=0
      for(let sy=0;sy<supersample;sy++)for(let sx=0;sx<supersample;sx++){
        const dx=(x+(sx+.5)/supersample-cx)/(w/2),dy=(y+(sy+.5)/supersample-cy)/(h/2)
        if(dx*dx+dy*dy<=1)hits++
      }
      out[y*width+x]=hits/(supersample*supersample)
    }
    return out
  }
  const gaussian=(input:Float64Array,sigma:number):Float64Array=>{
    const radius=Math.floor(4*sigma+.5), weights:number[]=[]
    let sum=0
    for(let k=-radius;k<=radius;k++){const v=Math.exp(-.5*(k/sigma)**2);weights.push(v);sum+=v}
    for(let i=0;i<weights.length;i++)weights[i]/=sum
    const tmp=new Float64Array(count),output=new Float64Array(count)
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)for(let k=-radius;k<=radius;k++)if(x+k>=0&&x+k<width)tmp[y*width+x]+=input[y*width+x+k]*weights[k+radius]
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)for(let k=-radius;k<=radius;k++)if(y+k>=0&&y+k<height)output[y*width+x]+=tmp[(y+k)*width+x]*weights[k+radius]
    return output
  }
  const premul=new Float64Array(count*4)
  const over=(alpha:Float64Array,rgb:readonly number[],opacity:number):void=>{
    for(let p=0;p<count;p++){
      const a=alpha[p]*opacity,i=p*4
      for(let c=0;c<3;c++)premul[i+c]=rgb[c]*a+premul[i+c]*(1-a)
      premul[i+3]=a+premul[i+3]*(1-a)
    }
  }
  over(gaussian(mask(source.glow),source.glow.runtimeGaussianSigmaSourcePixels),source.glow.rgb,source.glow.opacity)
  source.coreShapes.forEach(shape=>over(mask(shape),shape.rgb,1))
  const rgba=new Uint8Array(count*4)
  for(let i=0;i<rgba.length;i+=4){const a=premul[i+3];rgba[i+3]=Math.round(a*255);for(let c=0;c<3;c++)rgba[i+c]=a>0?Math.min(255,Math.round(premul[i+c]/a*255)):0}
  return rgba
}
