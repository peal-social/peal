using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What Peal can do to a post once it is live on a platform: delete it, or replace its text.
/// </summary>
[Serializable]
public record LivePostCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether Peal can replace the text of a post once it is live there. Not offered yet.
    /// </summary>
    [JsonPropertyName("edit")]
    public required bool Edit { get; set; }

    /// <summary>
    /// Why `edit` is false, when Peal knows.
    /// </summary>
    [JsonPropertyName("editBlockedBy")]
    public LivePostBlocker? EditBlockedBy { get; set; }

    /// <summary>
    /// Whether Peal can delete a post from the platform once it is live there, every part of it.
    /// </summary>
    [JsonPropertyName("unpublish")]
    public required bool Unpublish { get; set; }

    /// <summary>
    /// Why `unpublish` is false, when Peal knows.
    /// </summary>
    [JsonPropertyName("unpublishBlockedBy")]
    public LivePostBlocker? UnpublishBlockedBy { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
