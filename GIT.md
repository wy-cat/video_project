## git基本知识
工作区：你正在 VS Code 中修改的文件
暂存区：执行 git add 后，准备提交的文件
本地仓库：执行 git commit 后，保存到本地 Git 版本库
远程仓库：执行 git push 后，上传到 GitHub

## 常用命令
git add .   //暂存所有更改
git commit -m "这里写本次修改说明"   //对此次更改添加注释/修改说明
git branch -M main  //把当前分支重命名为 `main`。现在 GitHub 默认主分支一般叫 `main`，故可以不写
git remote add origin https://github.com/wy-cat/video_project.git //第一次关联远程仓库时使用
git remote set-url origin https://github.com/wy-cat/video_project.git    //已经关联过远程仓库/或者修改远程地址使用
git push -u origin main  //把本地 `main` 分支中的 commit 推送到 GitHub 远程仓库。origin：远程仓库的默认名字
 -u：建立本地 main 和远程 main 的关联，第一次使用 `-u` 后，后续可以直接：git push 

## 如果是一个新项目，第一次推送到 GitHub，一般流程如下：
```bash
git add .
git commit -m "first commit"
git branch -M main
git remote add origin https://github.com/wy-cat/video_project.git
git push -u origin main
```

## 以后每次修改代码后，一般只需要这三步：
```bash
git add .                           // 工作区 → 暂存区
git commit -m "这里写本次修改说明"   //暂存区 → 本地仓库
git push                           //本地仓库 → 远程仓库 GitHub
```

## GitHub 推送常见有两种方式：HTTPS 推送、SSH 推送

- SSH推送
```bash
github中配置ssh
git remote set-url origin git@github.com:wy-cat/video_project.git    //设置 SSH 地址
ssh -T git@github.com                                               //测试 SSH 是否连接成功
git push
```
- HTTPS推送
```bash
git remote set-url origin https://github.com/wy-cat/video_project.git
git push
```

## 已经 commit 了，但还没有 push，发现少提交了文件。
```bsh
git add 漏掉的文件
git commit --amend --no-edit
```

### 其他指令
git status  //查看当前文件状态（已更改未暂存，暂存未提交，提交未推送）
git reset --soft HEAD~1 //取消上一次 commit，但保留暂存区
git reset HEAD~1 //取消上一次 commit，并取消暂存
git log --oneline    //查看提交历史


