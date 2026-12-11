# FPGA BRAM、LUTRAM、寄存器与 DSP

## 推断片上存储

希望 Vivado 把缓存推断为 BRAM 时，先检查 RTL 的读时序、端口形态和复位写法。BRAM 使用同步读。带异步读的数组可能映射到 LUTRAM 或组合逻辑，取决于编码方式和目标器件。不要把大数组整片清零当作同步读 RAM 的默认复位方式。

## 按访问方式选资源

小容量且希望异步读出的查找表可以考虑 LUTRAM。较深的 LLR 或路径缓存可优先评估 BRAM，并把读取延迟算进调度。硬件乘加或乘累加可以考虑 DSP，资源映射仍由器件特性、位宽与综合结果决定。

## 如何确认资源落到了哪里

综合后查看 report_utilization，按层级核对 LUT、寄存器、BRAM 和 DSP 数量。实现中的优化可能改变最终资源用量。对照两版译码器时，用相同器件、同一设计层级和同一报告阶段。

## 原始资料

- [AMD Vivado Memory Inference Capabilities（UG901）](https://docs.amd.com/r/2025.2-English/ug901-vivado-synthesis/Memory-Inference-Capabilities)
- [AMD Vivado Synthesis（UG901）](https://docs.amd.com/r/en-US/ug901-vivado-synthesis)
- [AMD Report Utilization（UG906）](https://docs.amd.com/r/2024.2-English/ug906-vivado-design-analysis/Report-Utilization?contentId=udP9l9xK1Xi6r9J6HbD4Pw)
