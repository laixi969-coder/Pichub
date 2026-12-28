import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Box, BoxSelect, Move, Rotate3D, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import {
  Box3,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  PerspectiveCamera,
  Scene,
  Sphere,
  WebGLRenderer
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const blocked = '仅支持内嵌资源，请将外部贴图和缓冲区打包到 GLB 中'
const invalid = '未找到可显示的几何体，或文件格式不受支持'
const limit = 128 * 1024 * 1024

// Read the manifest before Three.js can issue subrequests. Blob URLs from the document
// itself are disallowed, so the only blobs accepted later come from GLTFLoader bufferViews.
function validateGLB(bytes) {
  const header = new DataView(bytes)
  if (
    bytes.byteLength < 20 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== bytes.byteLength ||
    header.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error(invalid)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, header.getUint32(12, true))))
  for (const entry of [...(json.images || []), ...(json.buffers || [])]) {
    if (entry.uri !== undefined && (typeof entry.uri !== 'string' || !/^data:/i.test(entry.uri)))
      throw Error(blocked)
  }
  // A sparse accessor can allocate far more memory than the source file.
  if (json.accessors?.some((a) => !Number.isSafeInteger(a.count) || a.count < 0 || a.count > 16_000_000))
    throw Error(invalid)
}

async function readModel(ext, bytes, manager) {
  if (ext === 'glb') {
    validateGLB(bytes)
    const gltf = await new GLTFLoader(manager).parseAsync(bytes, '')
    return { object: gltf.scene, all: gltf.scenes }
  }
  let object
  if (ext === 'obj') {
    // parse() handles geometry only. Do not resolve sidecar MTL files.
    object = new OBJLoader(manager).parse(new TextDecoder().decode(bytes))
  } else {
    // Match STLLoader's exact lower-case signature before trusting its binary triangle count.
    const prefix = new Uint8Array(bytes, 0, Math.min(9, bytes.byteLength))
    const isText = String.fromCharCode(...prefix).includes('solid')
    if (
      bytes.byteLength < 84 ||
      (!isText && 84 + 50 * new DataView(bytes).getUint32(80, true) !== bytes.byteLength)
    )
      throw Error(invalid)
    const geometry = new STLLoader(manager).parse(bytes)
    object = new Mesh(
      geometry,
      new MeshStandardMaterial({
        color: geometry.hasColors ? 0xffffff : 0xcdd1dc,
        vertexColors: !!geometry.hasColors
      })
    )
  }
  object.traverse((child) => {
    if (child.isMesh) for (const m of [child.material].flat()) m.side = DoubleSide
  })
  return { object, all: [object] }
}

function disposeScenes(scenes) {
  const resources = new Set(),
    images = new Set()
  for (const root of scenes)
    root.traverse((node) => {
      if (node.geometry) resources.add(node.geometry)
      if (node.skeleton) resources.add(node.skeleton)
      if (!node.material) return
      for (const m of [node.material].flat()) {
        resources.add(m)
        for (const value of Object.values(m))
          if (value?.isTexture) {
            resources.add(value)
            if (value.image?.close) images.add(value.image)
          }
      }
    })
  resources.forEach((r) => r.dispose())
  images.forEach((image) => image.close())
}

export default function Model({ item, url, onOpen }) {
  const viewport = useRef(null),
    actions = useRef(null)
  const [error, setError] = useState(''),
    [ready, setReady] = useState(false)
  const [wire, setWire] = useState(false),
    [pan, setPan] = useState(false),
    [triangles, setTriangles] = useState(0)
  useEffect(() => {
    const host = viewport.current
    const request = new AbortController(),
      manager = new LoadingManager(),
      blobs = new Set()
    let closed = false,
      renderer,
      controls,
      resizeObserver,
      scenes = []
    const releaseBlobs = () => {
      blobs.forEach((link) => URL.revokeObjectURL(link))
      blobs.clear()
    }
    manager.setURLModifier((link) => {
      if (/^blob:/i.test(link)) blobs.add(link)
      else if (!/^data:/i.test(link)) throw Error(blocked)
      if (closed) {
        releaseBlobs()
        throw Error(invalid)
      }
      return link
    })
    function release() {
      if (closed) return
      closed = true
      actions.current = null
      request.abort()
      manager.abort()
      resizeObserver?.disconnect()
      controls?.dispose()
      disposeScenes(scenes)
      releaseBlobs()
      if (renderer) {
        renderer.domElement.removeEventListener('webglcontextlost', lost)
        renderer.dispose()
        renderer.forceContextLoss()
        renderer.domElement.remove()
      }
    }
    function lost() {
      if (!closed) {
        setError('图形上下文已中断，请重新打开此素材')
        release()
      }
    }
    async function open() {
      const source = url(item)
      if (!/^(pichub-media|data|blob):/i.test(source)) throw Error(blocked)
      if (item.size > limit) throw Error('模型超过 128 MB，请用外部应用打开')
      const response = await fetch(source, { signal: request.signal })
      if (!response.ok) throw Error('无法读取本地模型')
      const bytes = await response.arrayBuffer()
      if (closed) return
      if (!bytes.byteLength || bytes.byteLength > limit) throw Error(invalid)
      const { object, all } = await readModel(item.ext.toLowerCase(), bytes, manager)
      if (closed) {
        disposeScenes(all)
        return
      }
      scenes = all
      releaseBlobs()
      const bounds = new Box3().setFromObject(object, true).getBoundingSphere(new Sphere())
      if (!Number.isFinite(bounds.radius) || bounds.radius <= 0) throw Error(invalid)
      const surfaces = new Set()
      let faces = 0
      object.traverse((child) => {
        if (!child.isMesh) return
        for (const material of [child.material].flat()) surfaces.add(material)
        const geo = child.geometry
        faces +=
          Math.floor((geo.index?.count || geo.attributes.position?.count || 0) / 3) *
          (child.isInstancedMesh ? child.count : 1)
      })
      setTriangles(faces)
      const scene = new Scene(),
        pivot = new Group()
      pivot.add(object)
      pivot.scale.setScalar(1 / bounds.radius)
      pivot.position.copy(bounds.center).multiplyScalar(-1 / bounds.radius)
      const key = new DirectionalLight(0xfff8ed, 2.4),
        rim = new DirectionalLight(0xd5deff, 1.5)
      key.position.set(4, 6, 5)
      rim.position.set(-5, 1, -3)
      scene.add(pivot, key, rim, new HemisphereLight(0xf6f8ff, 0xc8c1bc, 1.7))
      const camera = new PerspectiveCamera(38, 1, 0.005, 150)
      try {
        renderer = new WebGLRenderer({ antialias: true, alpha: true })
      } catch {
        throw Error('当前设备无法启用 WebGL 2，请使用外部应用')
      }
      const canvas = renderer.domElement
      canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab'
      canvas.setAttribute('aria-label', '三维模型，拖动旋转，右键平移，滚轮缩放')
      host.appendChild(canvas)
      canvas.addEventListener('webglcontextlost', lost)
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
      controls = new OrbitControls(camera, canvas)
      controls.minDistance = 0.08
      controls.maxDistance = 70
      const render = () => {
        if (!closed) renderer.render(scene, camera)
      }
      function reset() {
        controls.target.set(0, 0, 0)
        const halfFov = (camera.fov * Math.PI) / 360
        const angle = Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect))
        camera.position.set(1, 0.75, 2).setLength(1.1 / Math.sin(angle))
        controls.update()
      }
      function resize(initial = false) {
        const w = host.clientWidth,
          h = host.clientHeight
        if (!w || !h || closed) return
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h, false)
        if (initial) reset()
        render()
      }
      resize(true)
      // OrbitControls dispatches 'change' for drags and wheel zoom. An idle viewport uses no animation loop.
      controls.addEventListener('change', render)
      resizeObserver = new ResizeObserver(() => resize())
      resizeObserver.observe(host)
      actions.current = {
        reset,
        zoomIn: () => controls.dollyIn(0.8),
        zoomOut: () => controls.dollyOut(0.8),
        wireframe: (value) => {
          surfaces.forEach((material) => {
            material.wireframe = value
            material.needsUpdate = true
          })
          setWire(value)
          render()
        },
        translate: (value) => {
          controls.mouseButtons.LEFT = value ? MOUSE.PAN : MOUSE.ROTATE
          canvas.style.cursor = value ? 'move' : 'grab'
          setPan(value)
        }
      }
      setReady(true)
    }
    open().catch((err) => {
      if (closed) return
      const reason = err.message || ''
      setError(/^[\u4e00-\u9fff]/.test(reason) ? reason : invalid)
      release()
    })
    return release
  }, [item.id])

  if (error)
    return (
      <div className="phv-empty">
        <Box size={42} strokeWidth={1.4} />
        <strong>{item.name}</strong>
        <span>{error}</span>
        {onOpen && (
          <button className="phv-btn" onClick={() => onOpen(item)}>
            <ArrowUpRight size={15} />
            用默认应用打开
          </button>
        )}
      </div>
    )
  return (
    <div className="phv-image">
      <div ref={viewport} className="phv-canvas phv-back-auto" onDoubleClick={() => actions.current?.reset()}>
        {!ready && <div className="phv-hint">正在载入模型…</div>}
      </div>
      {ready && (
        <div className="phv-tools">
          <button
            className={'phv-btn' + (pan ? '' : ' on')}
            title="拖动旋转"
            aria-pressed={!pan}
            onClick={() => actions.current?.translate(false)}
          >
            <Rotate3D size={16} />
            旋转
          </button>
          <button
            className={'phv-btn' + (pan ? ' on' : '')}
            title="拖动平移"
            aria-pressed={pan}
            onClick={() => actions.current?.translate(true)}
          >
            <Move size={15} />
            平移
          </button>
          <i />
          <button className="phv-btn" title="缩小模型" onClick={() => actions.current?.zoomOut()}>
            <ZoomOut size={16} />
          </button>
          <button className="phv-btn" title="放大模型" onClick={() => actions.current?.zoomIn()}>
            <ZoomIn size={16} />
          </button>
          <button className="phv-btn" title="重置视角" onClick={() => actions.current?.reset()}>
            <RotateCcw size={15} />
            重置
          </button>
          {triangles > 0 && (
            <>
              <i />
              <button
                className={'phv-btn' + (wire ? ' on' : '')}
                aria-pressed={wire}
                title="线框模式"
                onClick={() => actions.current?.wireframe(!wire)}
              >
                <BoxSelect size={15} />
                线框
              </button>
              <span>{triangles.toLocaleString('zh-CN')} 个三角面</span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
