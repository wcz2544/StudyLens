# Vivado 时序报告怎么读

## WNS 与 TNS

WNS 是最差的建立时序裕量。若 WNS 为负，说明至少有一条被分析的建立路径未达要求。TNS 汇总违例端点的最差负裕量，可衡量整体违例程度。保持时序另看 WHS 和 THS。

## 时序通过的检查口径

时序签核要结合布线后的时序报告，核对建立、保持和未约束路径。最差裕量显示合格时，仍要检查时钟约束与异常路径是否覆盖了实际设计。对异常的时钟交互，回查其约束和跨域传输结构。

## 读违例路径

记录起点、终点、源和目标时钟、逻辑级数与连线延迟占比。逻辑级数高时排查长组合路径，布线延迟高时关注扇出或布局。每次优化都保留器件、时钟约束和实现阶段，便于复测比较。

## 原始资料

- [AMD Timing Summary Report（UG906）](https://docs.amd.com/r/2024.2-English/ug906-vivado-design-analysis/Report-Timing-Summary)
- [AMD Clock Interaction Report 指标说明（UG906）](https://docs.amd.com/api/khub/documents/1tipwNqhy1~RxTdCrHCn1g/content#page=48)
