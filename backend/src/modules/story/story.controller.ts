import { Body, Controller, HttpCode, Param, Post, BadRequestException, Inject } from '@nestjs/common';
import { StoryEngine } from './story.engine';
import { StoryGraph } from './story-graph.types';
import { STORY_ENGINE } from '../../app.tokens';

@Controller('story')
export class StoryController {
  constructor(@Inject(STORY_ENGINE) private readonly engine: StoryEngine) {}

  /** 发布并锁定剧本图（编辑后台调用）。 */
  @Post('graphs')
  @HttpCode(201)
  async publish(@Body() body: unknown) {
    try {
      const graph = (await this.engine.publishGraph(body)) as StoryGraph;
      return { scriptId: graph.scriptId, version: graph.version, locked: graph.locked, nodes: graph.nodes.length };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post('instances')
  @HttpCode(201)
  async start(
    @Body()
    body: {
      userId?: string;
      scriptId?: string;
      version?: string;
      entryNodeId?: string;
      characterIds?: string[];
    },
  ) {
    try {
      const inst = await this.engine.startInstance({
        userId: body.userId ?? '',
        scriptId: body.scriptId ?? '',
        version: body.version ?? '',
        entryNodeId: body.entryNodeId ?? '',
        characterIds: body.characterIds ?? [],
      });
      return { instanceId: inst.instanceId, currentNode: inst.currentNode };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post('instances/:id/choose')
  @HttpCode(200)
  async choose(@Param('id') id: string, @Body() body: { choiceId?: string }) {
    try {
      const snap = await this.engine.choose(id, body.choiceId ?? '');
      return { nodeId: snap.nodeId, facts: snap.facts, snapshotId: snap.snapshotId };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post('instances/:id/history')
  @HttpCode(200)
  async history(@Param('id') id: string) {
    return this.engine.history(id);
  }
}
