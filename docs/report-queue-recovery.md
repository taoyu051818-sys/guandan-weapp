# 上报队列隔离与恢复

牌局进程记录 `REPORT_QUARANTINED` 时，先按类型、事件 ID、状态码、错误码和时间定位原因。上报记录仍保留在原发件箱中。观战按场次暂停，结算只暂停对应事件。其他队列继续工作。连接中断、超时、HTTP 408、425、429 和服务端故障仍自动退避。确认被拒的 4xx 需要核对后恢复。开局的同步确认由开局协调器单独处理。

## 只读排查

在仓库根目录使用对应进程配置中的发件箱路径。以下命令只显示事件标识、序号、积压时间和隔离信息，不发送事件。

```sh
node scripts/report-queue.mjs status spectator "$GAME_SPECTATOR_OUTBOX_FILE"
node scripts/report-queue.mjs status result "$GAME_RESULT_OUTBOX_FILE"
```

运行中的上报器还可调用 `deliveryStatus()`。其中 `oldestAgeMs` 表示最老待确认事件的年龄，`failedAttempts` 是当前待确认事件的失败请求次数。隔离时次数与状态一同持久化，普通退避计数只在本进程中累计。没有事件时间的旧记录从加载时开始计时。

1. 核对平台同一场次的最后确认序号、对应收据和事件内容。对结算还要检查账本是否已入账。先修复目标服务的配置、版本或数据冲突。
2. 如存在同一 ID 对应不同正文或缺少前序事件，保持隔离，先从一致的备份或权威记录核实。不要改写原事件、跳过队首或手工补记积分。
3. 使用离线命令前停止该发件箱的写入进程，保存一份一致的备份。参数 `--writer-stopped` 表示操作人已确认停写，命令本身不会停服或加跨进程锁。选择下面与目标队列相符的一行，`EVENT_ID` 必须是隔离清单中的原始事件 ID。

```sh
node scripts/report-queue.mjs resume spectator "$GAME_SPECTATOR_OUTBOX_FILE" "$EVENT_ID" --writer-stopped
node scripts/report-queue.mjs resume result "$GAME_RESULT_OUTBOX_FILE" "$EVENT_ID" --writer-stopped
```

命令只清除目标隔离标记。重新启动牌局服务后，服务按原 ID 重放，观战按序号恢复。确认队列清空、收据匹配，且结算没有重复入账。若再次被拒，停止人工重试，继续核对原因。保留了相同的单进程 JSON 存储边界。
