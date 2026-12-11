# 用 ILA 抓板上握手和译码故障

## 选择探针

上板调试时，用 ILA 在相关逻辑时钟下采集内部信号。先选最小的探针集合，例如输入和输出的有效、就绪与帧尾信号，配合状态机、帧号、计数器或错误标志。

## 设置触发与波形窗口

如果需要看到输出堵塞，触发条件可设为输出有效且下游未就绪。将触发位置放在捕获窗口中间能保留事件前后样本。复位、输入进入和输出完成是否都能看到，还取决于可配置的采样深度。

## 如何用捕获结果定位

下发对应实现的编程文件，在 Hardware Manager 配置触发、启动捕获，再核对波形。通信译码可以先检查一帧是否真正进入和离开，再定位帧内某个路径计数或流水阶段是否推进。记录探针所属时钟域和触发条件。

## 原始资料

- [AMD Using Vivado Logic Analyzer to Debug the Design（UG908）](https://docs.amd.com/r/2026.1-English/ug908-vivado-programming-debugging/Using-Vivado-Logic-Analyzer-to-Debug-the-Design)
