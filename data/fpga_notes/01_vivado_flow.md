# Vivado 从 RTL 到上板的验证流程

## 行为仿真回答什么

行为仿真用测试平台检查 RTL 在复位、输入、输出和边界条件下的逻辑行为。译码器可用同一批已知输入对照参考模型，检查帧尾、首帧、背压与复位后的行为。行为仿真通过后，仍需检查实现后的时序报告。

## 综合与实现的交付物

综合把 RTL 转成目标器件上的逻辑网表，并可查看资源初估。实现阶段完成优化、布局和布线。布局布线结束后，报告会基于实现后的连线与时序模型检查约束。生成编程文件并上板，是后续验证步骤。

## 怎么定位仿真与上板不一致

先保留可重复的测试向量、参数、时钟和复位条件。需要检查延迟或门级行为时，按器件和工程支持情况使用布线后时序仿真。硬件上记录实际时钟、复位与握手信号，并核对编程文件来自哪次实现。

## 原始资料

- [AMD Vivado Logic Simulation（UG900）](https://docs.amd.com/r/en-US/ug900-vivado-logic-simulation/Running-Timing-Simulation)
- [AMD Vivado Report Timing Summary（UG906）](https://docs.amd.com/r/2024.2-English/ug906-vivado-design-analysis/Report-Timing-Summary)
