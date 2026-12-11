# CDC 跨时钟域与异步 FIFO

## 单比特状态

跨时钟域的单比特慢变化电平可以使用目标时钟域的同步寄存器链降低亚稳态传播概率。源端脉冲若短于目标域的采样机会，可能被漏采。脉冲事件用专门的脉冲同步或请求应答机制，并检查允许的事件间隔。

## 多位总线与持续数据流

相关的多位数据需要保持同一笔数据的一致性。配置总线偶尔跨域时，可使用带握手的数据同步。持续跨域数据流宜使用异步 FIFO，用独立写入与读取时钟传输数据。逐位同步相关数据可能得到不属于任何一次发送的组合值。

## FIFO 和复位验收

写域检查满标志，读域检查空标志，按所选 IP 的时钟域和复位要求使用控制信号。仿真至少覆盖两域时钟速率不等、满、空、连续写读和复位释放。检查次序、数据完整性和边界条件。

## 原始资料

- [AMD 单比特同步宏 XPM_CDC_SINGLE](https://docs.amd.com/r/en-US/ug974-vivado-ultrascale-libraries/XPM_CDC_SINGLE)
- [AMD 带握手的总线同步宏 XPM_CDC_HANDSHAKE](https://docs.amd.com/r/en-US/ug974-vivado-ultrascale-libraries/XPM_CDC_HANDSHAKE)
- [AMD 异步 FIFO 宏 XPM_FIFO_ASYNC](https://docs.amd.com/r/en-US/ug974-vivado-ultrascale-libraries/XPM_FIFO_ASYNC)
