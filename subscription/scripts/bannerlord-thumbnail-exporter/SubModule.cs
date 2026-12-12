using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using FilePath = System.IO.Path;
using TaleWorlds.Core;
using TaleWorlds.Engine;
using TaleWorlds.MountAndBlade;
using TaleWorlds.MountAndBlade.CustomBattle;
using TaleWorlds.MountAndBlade.View.Tableaus;
using TaleWorlds.MountAndBlade.View.Tableaus.Thumbnails;
using TaleWorlds.ObjectSystem;

namespace BannerlordThumbnailExporter;

public sealed class SubModule : MBSubModuleBase
{
    private Queue<string>? _pending;
    private string? _outputDirectory;
    private string? _logPath;
    private bool _waitingForRender;
    private bool _finished;
    private bool _gameLoadRequested;
    private int _startupTicks;
    private int _quitDelay;

    protected override void OnSubModuleLoad()
    {
        base.OnSubModuleLoad();
        WriteStartupLog("Submodule loaded.");
    }

    protected override void OnApplicationTick(float dt)
    {
        base.OnApplicationTick(dt);

        if (_finished)
        {
            if (++_quitDelay >= 30)
            {
                Utilities.QuitGame();
            }
            return;
        }

        if (!HasExportConfiguration())
        {
            return;
        }

        if (MBObjectManager.Instance == null)
        {
            StartItemDataLoadWhenReady();
            return;
        }

        if (_pending == null)
        {
            TryInitialize();
            return;
        }

        if (_waitingForRender)
        {
            return;
        }

        if (_pending.Count == 0)
        {
            File.WriteAllText(FilePath.Combine(_outputDirectory!, "export-complete.txt"), "complete");
            Log("Export complete.");
            _finished = true;
            return;
        }

        RenderNext(_pending.Dequeue());
    }

    private void TryInitialize()
    {
        if (ThumbnailCacheManager.Current == null || MBObjectManager.Instance == null)
        {
            return;
        }

        _outputDirectory = Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_OUTPUT");
        var itemListPath = Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_IDS");
        if (string.IsNullOrWhiteSpace(_outputDirectory) || string.IsNullOrWhiteSpace(itemListPath))
        {
            return;
        }

        Directory.CreateDirectory(_outputDirectory);
        _logPath = FilePath.Combine(_outputDirectory, "thumbnail-export.log");
        var ids = File.ReadAllLines(itemListPath)
            .Select(id => id.Trim())
            .Where(id => id.Length > 0)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        _pending = new Queue<string>(ids);
        Log($"Starting export for {ids.Length} item thumbnails.");
    }

    private void StartItemDataLoadWhenReady()
    {
        if (_gameLoadRequested || ++_startupTicks < 30 || GameStateManager.Current == null)
        {
            return;
        }

        _gameLoadRequested = true;
        WriteStartupLog("Loading Custom Battle item data.");
        MBGameManager.StartNewGame(new CustomGameManager());
    }

    private void RenderNext(string itemId)
    {
        var item = MBObjectManager.Instance.GetObject<ItemObject>(itemId);
        if (item == null)
        {
            Log($"MISSING {itemId}");
            return;
        }

        _waitingForRender = true;
        ItemThumbnailCreationData? request = null;
        request = new ItemThumbnailCreationData(
            item,
            string.Empty,
            texture =>
            {
                try
                {
                    texture.SaveToFile(FilePath.Combine(_outputDirectory!, $"{itemId}.png"), false);
                    Log($"EXPORTED {itemId}");
                }
                catch (Exception error)
                {
                    Log($"FAILED {itemId}: {error}");
                }
                finally
                {
                    ThumbnailCacheManager.Current?.DestroyTexture(request);
                    _waitingForRender = false;
                }
            },
            () =>
            {
                Log($"CANCELLED {itemId}");
                ThumbnailCacheManager.Current?.DestroyTexture(request);
                _waitingForRender = false;
            });
        ThumbnailCacheManager.Current.CreateTexture(request);
    }

    private static bool HasExportConfiguration()
    {
        return !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_OUTPUT"))
            && !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_IDS"));
    }

    private void Log(string message)
    {
        if (_logPath != null)
        {
            File.AppendAllText(_logPath, $"{DateTime.UtcNow:O} {message}{Environment.NewLine}");
        }
    }

    private static void WriteStartupLog(string message)
    {
        var outputDirectory = Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_OUTPUT");
        var directory = string.IsNullOrWhiteSpace(outputDirectory)
            ? FilePath.Combine(FilePath.GetTempPath(), "bannerlord-thumbnail-exporter")
            : outputDirectory;
        Directory.CreateDirectory(directory);
        File.AppendAllText(
            FilePath.Combine(directory, "thumbnail-export.log"),
            $"{DateTime.UtcNow:O} {message}{Environment.NewLine}");
    }
}
