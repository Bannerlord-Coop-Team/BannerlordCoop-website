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

/// <summary>Bannerlord submodule that renders each listed item's thumbnail to a PNG, then quits the game.</summary>
public sealed class SubModule : MBSubModuleBase
{
    // Ticks to wait after the game starts before loading Custom Battle item data.
    private const int StartupDelayTicks = 30;
    // Ticks to wait after the export finishes before quitting the game.
    private const int QuitDelayTicks = 30;

    private Queue<string>? _pending;
    private string? _outputDirectory;
    private string? _logPath;
    private bool _waitingForRender;
    private bool _finished;
    private bool _gameLoadRequested;
    private int _startupTicks;
    private int _quitDelay;

    /// <summary>Writes a startup log line when the game loads the submodule.</summary>
    protected override void OnSubModuleLoad()
    {
        base.OnSubModuleLoad();
        WriteStartupLog("Submodule loaded.");
    }

    /// <summary>Advances the export by one step per tick: load item data, start the queue, render the next item, or quit when done.</summary>
    protected override void OnApplicationTick(float dt)
    {
        base.OnApplicationTick(dt);

        if (_finished)
        {
            if (++_quitDelay >= QuitDelayTicks)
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

    /// <summary>Reads the output folder and item ID list from the environment and fills the render queue.</summary>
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

    /// <summary>Starts a Custom Battle game once, after the startup delay, so the item objects are loaded.</summary>
    private void StartItemDataLoadWhenReady()
    {
        if (_gameLoadRequested || ++_startupTicks < StartupDelayTicks || GameStateManager.Current == null)
        {
            return;
        }

        _gameLoadRequested = true;
        WriteStartupLog("Loading Custom Battle item data.");
        MBGameManager.StartNewGame(new CustomGameManager());
    }

    /// <summary>Requests a thumbnail for one item and saves it as &lt;itemId&gt;.png when the render completes.</summary>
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

    /// <summary>Returns true when both BANNERLORD_THUMBNAIL_OUTPUT and BANNERLORD_THUMBNAIL_IDS are set.</summary>
    private static bool HasExportConfiguration()
    {
        return !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_OUTPUT"))
            && !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("BANNERLORD_THUMBNAIL_IDS"));
    }

    /// <summary>Appends a timestamped line to the export log once the output folder is known.</summary>
    private void Log(string message)
    {
        if (_logPath != null)
        {
            File.AppendAllText(_logPath, $"{DateTime.UtcNow:O} {message}{Environment.NewLine}");
        }
    }

    /// <summary>Appends a timestamped line to the export log in the output folder, or a temp folder if none is set.</summary>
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
