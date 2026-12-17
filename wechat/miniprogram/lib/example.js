// Public examples for the simulator, independent of any live classroom.
module.exports = [
  {
    "id": 1,
    "title": "AI 提示词设计入门",
    "notice": "欢迎来上课。第 3 节配有 15 秒视频，试着放大播放，退出后可以接着看。",
    "version": 1,
    "teacher": "周老师",
    "lessons": [
      {
        "id": 1,
        "title": "从模糊需求到明确目标",
        "done": true,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">“写一篇文章”没有说明谁会阅读，也没有说明读完要做什么。先写下对象和期待的行动。例如，让第一次参加读书会的新成员了解流程，并带一本书到场。</p>",
            "index": 0
          }
        ]
      },
      {
        "id": 2,
        "title": "用约束控制输出",
        "done": true,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">把限制写成能检查的条件。比如要求通知在 120 字以内，包含时间、地点和准备物品。缺失的信息请用「待确认」占位，避免模型自行补全。</p>",
            "index": 0
          }
        ]
      },
      {
        "id": 3,
        "title": "给模型一个好例子",
        "done": false,
        "blocks": [
          {
            "type": "video",
            "file": "mp4"
          },
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">当你很难用形容词说清风格时，可以展示一对输入和输出。</p><p style=\"margin:0 0 .85em;white-space:pre-wrap\"><br></p><p style=\"margin:0 0 .85em;white-space:pre-wrap\">输入：周五读书会，地点未定。</p><p style=\"margin:0 0 .85em;white-space:pre-wrap\">输出：周五一起读书，请带一本想分享的书。地点待确认。</p><p style=\"margin:0 0 .85em;white-space:pre-wrap\"><br></p><p style=\"margin:0 0 .85em;white-space:pre-wrap\">再提供一条新输入，检查模型有没有照搬示例中的事实。</p>",
            "index": 0
          },
          {
            "type": "image",
            "file": "png",
            "alt": "把时间、地点和准备物品分开写，保留待确认的信息。"
          }
        ]
      },
      {
        "id": 4,
        "title": "建立自己的评测集",
        "done": false,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">收集一个常规案例、一个缺少日期的案例和一个时间冲突的案例。每次修改提示词都重跑这三条，分别记录事实正确性与格式合规性。</p>",
            "index": 0
          }
        ]
      }
    ]
  },
  {
    "id": 2,
    "title": "数据分析与可视化",
    "notice": "",
    "version": 1,
    "teacher": "周老师",
    "lessons": [
      {
        "id": 5,
        "title": "确认指标口径",
        "done": true,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">完课率需要明确分子、分母和时间窗口。同一批 50 人中有 30 人完成，按报名人数计算是 60%。若只看 40 名活跃学员则是 75%。</p>",
            "index": 0
          }
        ]
      },
      {
        "id": 6,
        "title": "选择合适的图表",
        "done": false,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">比较不同类别用条形图，观察随时间的变化用折线图。标注单位、样本量和统计区间，读者才能复核。</p>",
            "index": 0
          }
        ]
      },
      {
        "id": 7,
        "title": "从现象到判断",
        "done": false,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">先描述数据变化，再提出可能原因和下一步验证办法。同期增长不能直接证明因果关系。</p>",
            "index": 0
          }
        ]
      }
    ]
  },
  {
    "id": 3,
    "title": "产品思维与用户洞察",
    "notice": "",
    "version": 1,
    "teacher": "周老师",
    "lessons": [
      {
        "id": 8,
        "title": "准备一次用户访谈",
        "done": false,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">围绕最近发生的一次具体行为提问。把“你愿意用自动提醒吗”换成“上一次错过直播时发生了什么”，让对方还原情境。</p>",
            "index": 0
          }
        ]
      },
      {
        "id": 9,
        "title": "整理观察记录",
        "done": false,
        "blocks": [
          {
            "type": "text",
            "html": "<p style=\"margin:0 0 .85em;white-space:pre-wrap\">把原话、观察和解释分列记录。寻找多个受访者反复遇到的困难，保留与假设相反的证据。</p>",
            "index": 0
          }
        ]
      }
    ]
  }
]
