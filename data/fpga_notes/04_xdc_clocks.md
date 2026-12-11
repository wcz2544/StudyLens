# Vivado XDC 主时钟与生成时钟

## 外部主时钟

XDC 中用 create_clock 描述外部主时钟的周期和波形。板上输入时钟一般约束在相应端口。例如一个 100 MHz 的时钟周期是 10 ns，填写时仍要以实际板卡和设计配置为准。

## 有来源关系的生成时钟

需要手动描述分频、倍频或移相时，用 create_generated_clock 表达生成时钟与上游主时钟的关系。用明确的引脚或端口指定上游来源。MMCM 等专用资源有时会由工具推导生成时钟，先查询已有时钟，再补缺失约束。

## 核对约束

编制约束时，先核对时钟来源、频率、分频关系和跨域边界。查看 report_clocks 与时钟交互报告也能帮助发现缺失或不合理的关系。判断是否应该切断某组跨域时序之前，先确认真实时钟关系和 CDC 结构。

## 原始资料

- [AMD 主时钟示例（UG903）](https://docs.amd.com/r/2023.1-English/ug903-vivado-using-constraints/Primary-Clocks-Examples)
- [AMD 用户定义生成时钟（UG903）](https://docs.amd.com/r/en-US/ug903-vivado-using-constraints/User-Defined-Generated-Clocks)
