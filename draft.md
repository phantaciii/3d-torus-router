# 3D-Torus Router 可视化网站

## 项目概述

基于 `claude/ASIC/fix_router` 中已有的 4×4×4 3D-Torus 互联网络路由器 RTL 设计，构建一个交互式 3D 可视化网站。用户通过点击节点选择源和目的，网站实时计算并展示 P2P 和组播数据包的传输路径。

## 网络拓扑

- **规模**: 4×4×4 = 64 个节点
- **拓扑**: 3D-Torus（每个维度首尾相连形成环）
- **节点编址**: (X, Y, Z)，每维 0-3，全局 ID = X×16 + Y×4 + Z
- **端口方向**: Local / East(+X) / West(-X) / North(+Y) / South(-Y) / Up(+Z) / Down(-Z)

## 路由算法

### P2P 路由（维度序路由 DOR）

严格按 **X → Y → Z → Local** 顺序路由，每一维优先走最短路径（Torus 环绕）：

1. 若 XDEST ≠ XID，沿 X 维路由：
   - 若正向距离 ≤ 反向距离，走 East
   - 否则走 West（利用 Torus wrap-around）
2. X 到位后，若 YDEST ≠ YID，沿 Y 维路由（同理 North/South）
3. Y 到位后，若 ZDEST ≠ ZID，沿 Z 维路由（同理 Up/Down）
4. 三维均到位，从 Local 端口交付

**Torus 最短路径判断**（以 X 维为例，维度大小 N=4）：
- 正向距离 = (XDEST - XID + N) % N
- 反向距离 = (XID - XDEST + N) % N
- 选距离更短的方向；相等时选正向（East/North/Up）

**虚通道与 Dateline**：
- VC0：未跨越 dateline 的 P2P 包
- VC1：已跨越 dateline 的 P2P 包（VC0 → VC1 单向提升，防死锁）
- Dateline 位于每维节点 3 和节点 0 之间

### 组播路由（DOR 剪枝生成树）

组播使用 64-bit 掩码，每 bit 对应一个节点。路由基于 **DOR 剪枝的生成树**，不使用 Torus wrap-around 链路：

1. **扫描目标掩码**，判断哪些方向存在目标节点：
   - `has_east`: 存在 X > XID 的目标
   - `has_west`: 存在 X < XID 的目标
   - `has_north`: X 相同且 Y > YID 的目标
   - `has_south`: X 相同且 Y < YID 的目标
   - `has_up`: X、Y 相同且 Z > ZID 的目标
   - `has_down`: X、Y 相同且 Z < ZID 的目标
   - `has_local`: 本节点在掩码中

2. **DOR 剪枝规则**（根据入端口限制出方向，防环路）：
   - 从 **Local** 注入：可转发至所有方向
   - 从 **East/West** 进入：不回送入方向，可走 N/S/U/D/Local
   - 从 **North/South** 进入：不走 E/W 和入方向，只走剩余 N 或 S / U/D/Local
   - 从 **Up/Down** 进入：不走 E/W/N/S 和入方向，只走剩余 U 或 D / Local

3. 组播使用独立的 **VC2**，与 P2P 流量完全隔离

## 网站功能需求

### 核心交互

1. **3D 可视化**：用 Three.js 渲染 4×4×4 的 3D-Torus 网络
   - 64 个节点以球体表示，按 (X,Y,Z) 坐标排列
   - 常规链路以细线表示（6 个方向 × 64 节点 / 2 = 192 条）
   - Torus wrap-around 链路以虚线或不同颜色区分
   - 支持鼠标旋转、缩放、平移

2. **节点选择**：
   - 第一次点击节点：设为 **源节点**（高亮绿色）
   - 第二次点击另一节点：设为 **目的节点**（高亮红色）
   - 自动计算并显示路由路径
   - 再次点击可重置选择

3. **路径显示**：
   - **P2P 路径**：沿 DOR 顺序高亮经过的链路和中间节点，用动画箭头表示数据流方向，蓝色
   - **组播路径**：当切换到组播模式时，用户选源节点后，可勾选多个目的节点，显示生成树路径，橙色
   - 路径上的每一跳显示方向标签（E/W/N/S/U/D）

### 信息面板

- 显示源/目的坐标和全局 ID
- 显示路由路径的跳数和经过的每个节点
- 显示 VC 变化（P2P 模式下标注 dateline 穿越和 VC0→VC1 提升点）
- 显示组播模式下的掩码（64-bit）和扇出信息

### 模式切换

- **P2P 模式**：选两个节点，显示点对点最短路径
- **组播模式**：选一个源节点 + 多个目的节点，显示生成树

### 额外功能

- 节点悬停显示 tooltip：坐标 (X,Y,Z)、全局 ID
- 可切换显示/隐藏 wrap-around 链路
- 动画速度控制
- 路径步进回放（逐跳展示）

## 技术栈

- **前端框架**: React + TypeScript
- **3D 渲染**: Three.js（react-three-fiber）
- **UI 组件**: Tailwind CSS
- **构建工具**: Vite
- **部署**: 纯静态页面，无后端依赖

## 路由算法实现（JavaScript 移植）

将 `RC.sv` 中的路由逻辑移植为 TypeScript 函数：

```typescript
// P2P: 返回从 src 到 dst 的有序节点路径
function computeP2PRoute(src: Coord3D, dst: Coord3D): RouteStep[]

// 组播: 返回从 src 到 mask 指定节点集合的生成树
function computeMulticastTree(src: Coord3D, mask: bigint): MulticastTree
```

路由逻辑必须与 RTL 行为完全一致，包括：
- DOR 维度顺序 (X→Y→Z)
- Torus 最短路径选择方向
- 组播 DOR 剪枝规则（入方向限制出方向）
- 组播不走 wrap-around 链路
- VC 分配和 dateline 穿越检测
