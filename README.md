# CryptoRadar 加密项目监控分析系统

CryptoRadar 用于自动发现、核验、跟踪和分析加密项目机会，重点覆盖空投、测试网、积分、挖矿、PoW、推广奖励、节点等可参与机会。

系统采用本地优先采集、服务器展示处理、MySQL 持久化的生产形态：

- X / Twitter 等高风控来源在本地已登录 Chrome 中自动化采集。
- Bitcointalk、空投站、公开公告和项目资料进入候选库后再核验。
- 所有发现的项目先进入候选库，按状态区分，不因未验证而丢失。
- 公开项目库只展示已通过证据核验且具备当前参与价值的项目。
- 项目名称保持原名，页面状态、分析、风险和教程以中文展示。
- 不引入 Redis、Celery 等额外任务队列组件。
- 不自动执行钱包操作、签名、转账或合约交互。

## 交付文档

- [交付文档索引](docs/交付文档索引.md)
- [项目整体方案](docs/项目整体方案.md)
- [详细设计文档](docs/详细设计文档.md)
- [数据库设计文档](docs/数据库设计文档.md)
- [测试与验收文档](docs/测试与验收文档.md)

## 生产入口

| 项目 | 地址 |
| --- | --- |
| Web | `http://YOUR_SERVER_IP:3000` |
| API | `http://YOUR_SERVER_IP:8010` |
| 生产目录 | `/opt/crypto-radar` |
| 数据库 | MySQL `YOUR_SERVER_IP/crypto_radar` |

部署、环境变量、systemd 服务和回滚方式见 [部署手册](docs/operations/deploy.md)。
