# AXI4-Stream 握手、背压与帧尾

## 一拍什么时候完成

在时钟上升沿，只有 TVALID 和 TREADY 同时为 1 才传输一拍。TVALID 表示发送端持有有效负载，TREADY 表示接收端当前可以接收。发送端可以先置 TVALID，等待接收端完成握手。

## 发生背压时

当 TVALID 为 1 而 TREADY 为 0，发送端保持 TVALID、TDATA 和已启用的 TLAST 等边带信号稳定，直到这一拍被接收。计数器、地址和帧内位置应按真实握手推进。

## 帧尾和计数

TLAST 标识当前有效数据拍在应用定义的数据包末尾。译码器按帧对接时，只有同时握手的 TLAST 才计为已接收的帧尾。用波形核对丢帧时，检查最后一拍在多周期背压期间是否被误重复计数。

## 原始资料

- [AMD TREADY/TVALID 握手说明](https://docs.amd.com/r/2020.2-English/ug1483-model-composer-sys-gen-user-guide/AXI4-Stream-Support-in-System-Generator?contentId=2mQfoRoKlSBiX2K~QqcI1w)
- [AMD AXI4-Stream Protocol Checker（PG145）](https://docs.amd.com/api/khub/documents/SLWzYbqIew1c8Si3gFkbjA/content#page=9)
