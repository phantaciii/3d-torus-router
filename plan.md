# 3D-Torus 路由器交互式可视化网站

## 目标描述

构建一个静态的、交互式的 3D 可视化网站，用于展示 4×4×4 3D-Torus 互联网络路由器的行为。网站允许用户选择源节点和目的节点，实时计算并可视化 P2P 和组播数据包的路由路径。路由逻辑从现有的 RTL 实现（RC.sv）移植而来，必须在每次路由器本地计算中产生与 RTL 完全一致的下一跳和 VC 决策。RTL 源码位于 `/Users/gaolu/claude/ASIC/fix_router/router_rebuild.0427/`，是唯一的真实来源（source of truth）。

## 验收标准

遵循 TDD 理念，每条标准包含正向测试和反向测试以实现确定性验证。

- AC-1: 路由器本地 P2P 函数对所有 4096 个 (src, dst) 对产生正确的 `dest[6:0]` 和 `next_vc`
  - 正向测试（预期通过）：
    - 自交付：src=(0,0,0), dst=(0,0,0) → dest=0b0000001 (local), vc 不变
    - 简单 East：src=(0,0,0), dst=(1,0,0) → dest bit 6 置位 (east)
    - 环绕 West：src=(0,0,0), dst=(3,0,0) → dest bit 4 置位 (west)，跨越 dateline，VC0→VC1
    - 多维路由：src=(0,0,0), dst=(2,3,1) → 第一跳仅 East（DOR X 优先）
  - 反向测试（预期失败）：
    - 在 X 未路由完成前路由 Y（如 src=(0,0,0), dst=(2,1,0) 第一跳不应输出 North）
    - P2P 同时产生多个方向位（P2P 是单下一跳）
  - AC-1.1: 距离为 2 的平局情况匹配 RTL（始终选择正方向，无最短路径选择）
    - 正向：src=(0,0,0), dst=(2,0,0) → East (XDEST>XID)；src=(2,0,0), dst=(0,0,0) → West (XDEST<XID)
    - 反向：src=(0,0,0), dst=(2,0,0) 不应产生 West，即使 torus 距离相等

- AC-2: P2P VC 转换完全匹配 RTL
  - 正向测试：
    - VC0 数据包跨越 dateline（节点 3→0 或 0→3）提升为 VC1
    - VC1 数据包即使未跨越 dateline 也保持 VC1（粘性）
    - 到达目的地的数据包保持 cur_vc 不变
  - 反向测试：
    - VC1 数据包不得降级为 VC0
    - 非 dateline 环绕（如节点 1→3）不得触发 VC 提升

- AC-3: 组播剪枝匹配 RTL 的全部 7 个输入端口规则
  - 正向测试：
    - 从 Local 注入：可转发至 E, W, N, S, U, D（无 local 回环）
    - 从 East 进入：可转发至 W, N, S, U, D, Local（仅阻止 East）
    - 从 West 进入：可转发至 E, N, S, U, D, Local（仅阻止 West）
    - 从 North 进入：可转发至 S, U, D, Local（阻止 E, W, North）
    - 从 South 进入：可转发至 N, U, D, Local（阻止 E, W, South）
    - 从 Up 进入：可转发至 D, Local（阻止 E, W, N, S, Up）
    - 从 Down 进入：可转发至 U, Local（阻止 E, W, N, S, Down）
  - 反向测试：
    - 从 North 进入且 has_east=true → 不得输出 East
    - 从 Up 进入且 has_north=true → 不得输出 North

- AC-4: 组播使用 DOR 剪枝分支树，不使用 torus 环绕链路
  - 正向测试：
    - 组播掩码扫描使用严格的 `x > XID` / `x < XID` 比较（无取模运算）
    - 中间节点基于输入端口剪枝规则正确分支
  - 反向测试：
    - 组播路径不得包含任何环绕跳（任何维度的 3→0 或 0→3）

- AC-5: 源注入时抑制本地自交付；中转节点在掩码位匹配时进行本地交付
  - 正向测试：
    - 源节点 (0,0,0) 掩码 bit 0 置位：从 Local 注入时 dest 中不包含 local
    - 中转节点 (1,0,0) 掩码位匹配 (1,0,0)：dest 中包含 local
  - 反向测试：
    - 源注入且自身掩码位置位时不得产生 local 交付

- AC-6: 组播始终使用 VC2，与输入 VC 无关
  - 正向测试：
    - 任何组播数据包在任何跳 → next_vc = 2
  - 反向测试：
    - 组播数据包不得被分配 VC0 或 VC1

- AC-7: 位级编码正确性
  - 正向测试：
    - dest[6:0] = {east, south, west, north, up, down, local} 匹配 RTL 顺序
    - 掩码 bit N 对应 GLOBAL_ID = N，其中 GLOBAL_ID = X×16 + Y×4 + Z
    - 源注入：P2P → VC0，组播 → VC2
  - 反向测试：
    - dest 位顺序不得是字母序或端口号顺序

- AC-8: 3D 拓扑渲染 64 个节点、144 条常规链路和 48 条环绕链路，有视觉区分
  - 正向测试：
    - 恰好 64 个球体节点位于整数坐标 (X,Y,Z)，X,Y,Z ∈ {0,1,2,3}
    - 144 条非环绕链路（每维 3 条 × 4×4 = 每维 48 条 × 3 个维度）
    - 48 条环绕链路（每环 1 条 × 4×4 = 每维 16 条 × 3 个维度）
    - 环绕链路视觉上可区分（不同颜色或虚线样式）
  - 反向测试：
    - 链路数量不得是无差别的 192 条（草案描述不正确）

- AC-9: 交互式 P2P 模式，包含动画路径、VC 标签、方向标签和 dateline 标注
  - 正向测试：
    - 点击源节点（绿色高亮），点击目的节点（红色高亮），路径以蓝色动画显示
    - 每一跳显示方向标签（E/W/N/S/U/D）
    - Dateline 穿越点标注 VC0→VC1 指示器
    - 点击可重置选择
  - 反向测试：
    - 点击同一节点作为源和目的应显示自交付（local），而非报错

- AC-10: 交互式组播模式，支持双重选择（3D 点击 + 网格/十六进制编辑器），显示树和扇出信息
  - 正向测试：
    - 在 3D 中选择源节点，然后通过 3D 点击或 4×4×4 网格编辑器选择目的节点
    - 十六进制掩码显示与网格/3D 选择同步
    - 树以橙色渲染，显示每节点扇出计数
  - 反向测试：
    - 空掩码（无目的节点）不应崩溃；应仅显示源节点

- AC-11: 路由核心独立于 UI，由自动化测试覆盖并与 RTL 黄金向量验证
  - 正向测试：
    - 路由核心模块零 React/Three.js 导入
    - 测试套件从 RTL 仿真（iverilog/verilator）生成或加载黄金向量
    - 所有 4096 个 P2P 对通过黄金向量验证
    - 按端口的组播掩码目标套件通过黄金向量验证
  - 反向测试：
    - 任何路由核心测试失败必须阻止构建

- AC-12: 构建为静态 Vite 包，无需后端即可部署
  - 正向测试：
    - `npm run build` 生成可由任何静态文件服务器提供的 dist/ 目录
    - 无运行时 API 调用或后端依赖
  - 反向测试：
    - 构建不得需要环境变量或后端 URL

- AC-13: 源注入 VC 分配与 RC 中转逻辑分开建模
  - 正向测试：
    - 本地注入函数：P2P 模式 → VC0，组播模式 → VC2
    - 中转 RC 函数：根据 cur_vc、mode 和 dateline 穿越计算 next_vc
  - 反向测试：
    - 注入不得使用 RC 的基于 dateline 的 VC 逻辑；RC 不得硬编码注入默认值

- AC-14: 路由器本地调试面板显示每跳路由决策
  - 正向测试：
    - 对活动路径中的每一跳：显示输入端口、输出 dest[6:0] 位、VC 前/后、dateline 穿越标志
    - 调试面板在路径变化时更新
  - 反向测试：
    - 调试面板不得显示时序/周期信息（超出范围）

- AC-15: 预设特殊场景可用于快速验证
  - 正向测试：
    - 至少 5 个预设，包括：距离 2 平局、环绕 dateline 穿越、从 Local 的组播扇出、从 East 进入（West 允许）的组播、自交付
    - 点击预设加载源/目的/掩码并显示结果
  - 反向测试：
    - 预设不得包含时序相关的场景

- AC-16: 桌面优先布局，基本支持平板视口响应式
  - 正向测试：
    - 桌面端（宽度 1280px+）完整功能
    - 平板端（宽度 768px+）可用布局，面板可堆叠
  - 反向测试：
    - 手机尺寸视口（< 768px）不要求优化

## 路径边界

路径边界定义了实现质量和选择的可接受范围。

### 上界（最大可接受范围）

实现包含全部 16 条验收标准：经 RTL 黄金向量验证的完整路由核心测试、P2P 和组播双模式交互式 3D 可视化、双重组播选择（3D + 网格编辑器）、路由器本地调试面板、预设特殊场景、带 VC 标注的动画路径渲染，以及精心设计的桌面优先响应式 UI。路由核心测试套件覆盖全部 4096 个 P2P 对和经 RTL 仿真输出验证的综合按端口组播掩码套件。

### 下界（最小可接受范围）

实现包含经 RTL 黄金向量验证的路由核心（全部 4096 个 P2P 对和按端口组播测试）、功能性 3D 拓扑和节点选择、带 VC 标注的 P2P 路径显示、至少支持 3D 点击选择的组播树显示、基础信息面板和静态 Vite 构建。调试面板、预设、网格掩码编辑器和动画润色可以最简化但必须存在且功能正常。

### 允许的选择

- **技术栈**：按草案固定 — React + TypeScript + Three.js (react-three-fiber) + Tailwind CSS + Vite
- **路由逻辑**：按 RTL 固定 — 必须精确匹配 RC.sv，使用 RTL 的比较式路由（非 torus 最短路径数学）
- **RTL 仿真器**：可使用 iverilog 或 verilator 生成黄金向量
- **状态管理**：可使用 React context、zustand 或 jotai（偏好轻量级）
- **3D 控制**：可使用 @react-three/drei 的 OrbitControls 或等效方案
- **测试框架**：可使用 vitest（Vite 原生）或 jest
- **节点布局**：固定在整数网格位置；视觉间距/缩放灵活
- **不得使用**：后端服务、数据库、服务端渲染、用于路由计算的 WebGL 计算着色器

## 可行性提示与建议

> **注意**：本节仅供参考和理解，是概念性建议而非规定性要求。

### 概念方案

**路由器本地引擎（第 1 层）**：
```typescript
interface RouterLocalResult {
  dest: number;       // 7-bit: {east, south, west, north, up, down, local}
  nextVC: number;     // 0, 1, or 2
  datelineCrossed: boolean;
}

// 主要等价性目标 — 镜像 RC.sv 组合逻辑
function computeRouterLocal(
  coord: Coord3D,      // 当前路由器 (X, Y, Z)
  mode: 'p2p' | 'multicast',
  dst: Coord3D,        // P2P 目的地（组播时忽略）
  mask: bigint,        // 组播掩码（P2P 时忽略）
  inputPort: Port,     // 数据包从哪个端口到达
  curVC: number        // 当前虚通道
): RouterLocalResult
```

**路径构建器（第 2 层）** 逐跳调用 `computeRouterLocal` 构建端到端路径/树。

**可视化层（第 3 层）** 消费路径/树数据结构，使用 react-three-fiber 渲染。

### 相关参考

- `/Users/gaolu/claude/ASIC/fix_router/router_rebuild.0427/RC.sv` — 路由计算模块（主要移植来源）
- `/Users/gaolu/claude/ASIC/fix_router/router_rebuild.0427/router_wrapper.sv` — 顶层路由器实例化，VC 分配
- `/Users/gaolu/claude/ASIC/fix_router/router_rebuild.0427/vc_in_allocator_local.sv` — 本地注入 VC 分配（P2P→VC0, Cast→VC2）
- `/Users/gaolu/claude/ASIC/fix_router/router_rebuild.0427/channel_allocator.sv` — dest[6:0] 编码和端口排序
- `/Users/gaolu/claude/ASIC/fix_router/router_rebuild/sim/tb_rc.sv` — 现有 RC 测试平台（黄金向量生成参考）

### RTL 特定实现注意事项

与草案文档不一致的关键行为，必须匹配 RTL：

1. **P2P 方向选择**：RTL 使用 `XDEST > XID` / `XDEST < XID` 以及仅针对 (N-1, 0) 和 (0, N-1) 的特殊环绕情况。它不计算 torus 距离。距离为 2 的平局始终选择正方向。

2. **组播 East/West 剪枝**：从 East 输入时 West 是允许的（仅阻止 East）。从 West 输入时 East 是允许的（仅阻止 West）。草案对此描述不正确。

3. **源自交付**：本地注入（inputPort=Local）时，即使源节点的掩码位被设置，local 输出也被抑制。中转节点在其掩码位被设置时会进行本地交付。

4. **dest[6:0] 位排序**：`{east[6], south[5], west[4], north[3], up[2], down[1], local[0]}` — 非字母序。

5. **Dateline 位置**：在每个维度的节点 (N-1) 和节点 0 之间。仅环绕跳（3→0 或 0→3）跨越它。如 1→3 的跳不跨越 dateline。

## 依赖关系与顺序

### 里程碑

1. **Milestone 1：项目脚手架和 RTL 黄金向量**
   - 搭建 Vite + React + TypeScript + Tailwind 项目
   - 从 RTL 仿真生成 P2P（全部 4096 对）和组播（按端口目标掩码）的黄金向量
   - 建立测试基础设施（vitest）

2. **Milestone 2：路由核心引擎**
   - 实现匹配 RC.sv 的 `computeRouterLocal`
   - 实现源注入 VC 逻辑（与 RC 分离）
   - 实现 `computeP2PRoute`（使用 computeRouterLocal 逐跳构建）
   - 实现 `computeMulticastTree`（使用 computeRouterLocal 递归构建树）
   - 通过全部黄金向量测试

3. **Milestone 3：3D 拓扑可视化**
   - 在网格位置渲染 64 个球体节点
   - 渲染 144 条常规链路 + 48 条环绕链路并视觉区分
   - 添加轨道/缩放/平移控制
   - 节点悬停提示（坐标 + 全局 ID）

4. **Milestone 4：P2P 交互模式**
   - 节点点击选择（源绿色，目的红色）
   - 路径计算和动画渲染（蓝色，方向箭头）
   - VC 标注和 dateline 穿越显示
   - 路径详情信息面板
   - 逐步回放

5. **Milestone 5：组播交互模式**
   - 源选择 + 3D 目的点击
   - 4×4×4 网格掩码编辑器带十六进制显示
   - 组播树渲染（橙色，扇出标签）
   - 掩码/扇出信息面板

6. **Milestone 6：调试面板、预设和完善**
   - 路由器本地调试面板（每跳 dest 位、VC、输入端口）
   - 预设特殊场景（5+ 个案例）
   - 环绕链路显示/隐藏切换
   - 动画速度控制
   - 桌面优先响应式布局
   - 模式切换器（P2P/组播）

里程碑依赖：M1 → M2 → M3（仅拓扑部分独立于 M2）→ M4（需要 M2 + M3）→ M5（需要 M2 + M3）→ M6（需要 M4 + M5）。M4 和 M5 在 M2 + M3 完成后可并行推进。

## 任务分解

每个任务必须包含恰好一个路由标签：
- `coding`：由 Claude 实现
- `analyze`：通过 Codex 执行（`/humanize:ask-codex`）

| Task ID | 描述 | 目标 AC | 标签 (`coding`/`analyze`) | 依赖 |
|---------|------|---------|---------------------------|------|
| task1 | 搭建 Vite + React + TypeScript + Tailwind + react-three-fiber 项目 | AC-12 | coding | - |
| task2 | 分析 RC.sv 提取精确的 P2P 路由逻辑作为 TypeScript 移植的伪代码 | AC-1, AC-1.1 | analyze | - |
| task3 | 分析 RC.sv 提取精确的组播剪枝逻辑和掩码扫描作为伪代码 | AC-3, AC-4, AC-5 | analyze | - |
| task4 | 分析 RC.sv 和 vc_in_allocator_local.sv 提取 VC 分配逻辑 | AC-2, AC-6, AC-7, AC-13 | analyze | - |
| task5 | 创建 RTL 测试平台并为全部 4096 个 P2P 对生成黄金向量 | AC-1, AC-11 | coding | task2 |
| task6 | 创建 RTL 测试平台并为组播（按端口目标掩码）生成黄金向量 | AC-3, AC-11 | coding | task3 |
| task7 | 实现 P2P 模式的 computeRouterLocal | AC-1, AC-1.1, AC-7 | coding | task2, task5 |
| task8 | 实现组播模式的 computeRouterLocal | AC-3, AC-4, AC-5, AC-7 | coding | task3, task6 |
| task9 | 实现源注入 VC 分配（与 RC 逻辑分离） | AC-13 | coding | task4 |
| task10 | 在 computeRouterLocal 中实现 P2P VC 转换逻辑 | AC-2 | coding | task4, task7 |
| task11 | 实现组播 VC 分配（始终 VC2） | AC-6 | coding | task8 |
| task12 | 实现 computeP2PRoute（端到端路径构建器） | AC-1 | coding | task7, task10 |
| task13 | 实现 computeMulticastTree（递归树构建器） | AC-3, AC-4, AC-5 | coding | task8, task11 |
| task14 | 编写针对黄金向量的全面路由核心测试 | AC-11 | coding | task5, task6, task12, task13 |
| task15 | 审查路由核心测试覆盖率和边缘情况 | AC-1, AC-3, AC-11 | analyze | task14 |
| task16 | 构建 3D 拓扑：64 个节点 + 144 条常规链路 + 48 条环绕链路 | AC-8 | coding | task1 |
| task17 | 添加轨道/缩放/平移控制和节点悬停提示 | AC-8 | coding | task16 |
| task18 | 实现 P2P 节点选择（点击源/目的）和带动画的路径渲染 | AC-9 | coding | task12, task16 |
| task19 | 为 P2P 路径添加 VC 标签、方向标签、dateline 标注 | AC-9, AC-14 | coding | task18 |
| task20 | 构建 P2P 模式信息面板（路径详情、跳数、VC 变化） | AC-9 | coding | task18 |
| task21 | 实现组播源选择 + 3D 目的点击 | AC-10 | coding | task13, task16 |
| task22 | 构建 4×4×4 网格掩码编辑器带十六进制显示 | AC-10 | coding | task21 |
| task23 | 实现组播树渲染（橙色，扇出标签） | AC-10 | coding | task21 |
| task24 | 构建路由器本地调试面板 | AC-14 | coding | task19, task23 |
| task25 | 创建预设特殊场景（5+ 个案例） | AC-15 | coding | task18, task21 |
| task26 | 添加模式切换器、环绕链路切换、动画速度控制 | AC-9, AC-10 | coding | task18, task21 |
| task27 | 实现逐步路径回放 | AC-9 | coding | task18 |
| task28 | 应用桌面优先响应式布局 | AC-16 | coding | task24, task25, task26 |
| task29 | 最终集成审查和边缘情况分析 | 全部 | analyze | task28 |

## Claude-Codex 审议

### 共识

- 将纯路由核心与 React/Three.js UI 分离是正确的架构
- 范围限于路由计算和下一跳等价性；不包含时序/争用/背压仿真
- RTL 是唯一的真实来源；草案描述与 RTL 行为冲突时以 RTL 为准
- `computeRouterLocal` 作为主要正确性边界镜像了 RTL 合约
- P2P 路由使用 RTL 的直接比较逻辑，而非 torus 最短路径数学
- 组播剪枝：从 East 进入允许 West，从 West 进入允许 East（草案已更正）
- 拓扑计数：144 条非环绕 + 48 条环绕 = 共 192 条链路
- 自动化 RTL 黄金向量比较是正确性保证的必要条件
- VC 转换和 dateline 穿越是非平凡的，必须显式测试
- 4 层架构（路由器本地、路径构建器、可视化、UI）是合适的

### 已解决的分歧

- **主要正确性边界**：Codex 认为 `computeP2PRoute`/`computeMulticastTree` 作为等价性目标过于高层。解决方案：添加 `computeRouterLocal` 作为主要边界，路径/树构建器从中派生。理由：镜像 RTL 的每路由器合约。

- **P2P 测试覆盖**：Codex 认为 4032 个非自身对不完整。解决方案：扩展到全部 4096 对，包括 64 个自交付情况。理由：自交付在 RC.sv 中是显式的。

- **组播测试策略**：Codex 认为"穷举"对 2^64 掩码空间不是真正的计划。解决方案：定义按端口的目标掩码套件，覆盖每种允许/剪枝输出组合，加上受约束的随机掩码。理由：可行且覆盖所有剪枝规则。

- **自动化 vs 手动验证**：Codex 认为鉴于已发现的文档/RTL 不一致，手动检查太弱。解决方案：CI 中要求自动化 RTL 比较。理由：实现开始前就已发现三处不一致。

- **"线性生成树"措辞**：Codex 指出这具有误导性。解决方案：改为"DOR 剪枝分支树"。理由：组播产生的是树而非路径。

### 收敛状态

- 最终状态：`converged`
- 轮次：2
- 第 1 轮：识别 7 项必要变更，全部纳入
- 第 2 轮：0 项必要变更，0 项分歧，4 项可选改进

## 待定用户决策

- DEC-1: 路由器本地调试面板
  - Claude 立场：包含此面板有助于验证 RTL 一致性
  - Codex 立场：推荐用于调试单个跳的路由决策
  - 权衡摘要：少量额外 UI 工作 vs. 显著的验证价值
  - 决策状态：`包含`（用户已确认）

- DEC-2: 组播目的选择方式
  - Claude 立场：同时支持 3D 点击和网格/十六进制编辑器
  - Codex 立场：两者兼备是最佳 UX
  - 权衡摘要：双重输入增加实现工作量，但覆盖直觉（3D）和精确（掩码）两种工作流
  - 决策状态：`3D + 网格编辑器`（用户已确认）

- DEC-3: 视口支持级别
  - Claude 立场：桌面优先，基本支持平板响应式
  - Codex 立场：移动端支持待定
  - 权衡摘要：完整移动端支持需要大量 3D 交互触控重新设计
  - 决策状态：`桌面优先，基本支持平板`（用户已确认）

- DEC-4: 预设特殊场景
  - Claude 立场：包含以便快速视觉验证
  - Codex 立场：可选但有用
  - 权衡摘要：少量工作，展示 RTL 特定行为的高价值
  - 决策状态：`包含预设`（用户已确认）

## 实现注意事项

### 代码风格要求
- 实现代码和注释不得包含计划特定术语如 "AC-"、"Milestone"、"Step"、"Phase" 或类似的工作流标记
- 这些术语仅用于计划文档，不用于生成的代码库
- 在代码中使用描述性的、领域相关的命名

### 数据类型约定
- 组播掩码：使用 `bigint` 进行 64 位掩码运算
- 坐标：`{ x: number, y: number, z: number }`，值为 0-3
- 全局 ID：`number`，计算为 `x * 16 + y * 4 + z`
- dest 位：`number`（7 位），使用命名常量标识位位置
- VC：`number`（0、1 或 2）

### RouteStep / 树边模式
```typescript
interface RouteStep {
  node: Coord3D;
  inPort: Port;
  outPort: Port;
  vcBefore: number;
  vcAfter: number;
  datelineCrossed: boolean;
  direction: Direction; // E/W/N/S/U/D/Local
}
```

### 黄金向量格式
固定为确定性格式：JSON 数组，元素为 `{ routerCoord, mode, dst, mask, inputPort, curVC, expectedDest, expectedNextVC }`。从 RTL 仿真一次性生成并提交到仓库。

--- Original Design Draft Start ---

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

--- Original Design Draft End ---
